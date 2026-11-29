import copy
import importlib.util
from pathlib import Path
import sys
import tempfile
import unittest
from xml.dom import minidom

path = Path(__file__).resolve().parents[1] / "ai-resource-host.py"
spec = importlib.util.spec_from_file_location("ai_resource_host", path)
host = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = host
spec.loader.exec_module(host)

INVENTORY = {
    "domains": {"inference": "ai-infer", "training": "ai-train"},
    "gpus": {"A": "0000:41:00.0", "B": "0000:81:00.0"},
    "networks": {"internal": "lan", "inference-isolated": "infer-lab",
                 "training-offline": "train-off", "training-proxy": "train-dmz"},
}
BALANCED = {"schemaVersion": 1, "workloads": {
    "inference": {"gpus": ["A"], "vcpus": 32, "memoryGiB": 192, "network": "internal"},
    "training": {"gpus": ["B"], "vcpus": 40, "memoryGiB": 224, "network": "training-proxy"}}}


def domain(name, bus, zone):
    return f"""<domain type="kvm">
    <name>{name}</name><memory unit="MiB">1024</memory><vcpu>2</vcpu>
    <metadata><mb:note xmlns:mb="urn:company">保留</mb:note></metadata>
    <devices><disk type="file" device="disk"><source file="/vm/{name}.qcow2"/></disk>
    <interface type="network"><source network="{zone}"/><model type="virtio"/></interface>
    <hostdev mode="subsystem" type="pci" managed="yes"><source>
    <address domain="0x0000" bus="0x{bus}" slot="0x00" function="0x0"/>
    </source></hostdev></devices></domain>"""


class Hypervisor:
    def __init__(self):
        self.guests = {"ai-infer": host.Domain(domain("ai-infer", "41", "lan"), True),
                       "ai-train": host.Domain(domain("ai-train", "81", "train-dmz"), True)}
        self.failures = set()
        self.writes = []
        self.running = set()
        self.occupied = False

    def stopped(self, name):
        if name in self.running:
            raise host.Problem("仍运行")
        return copy.copy(self.guests[name])

    def check_networks(self, inv, workloads):
        pass

    def check_hardware(self, inv, workloads):
        pass

    def check_other_guests(self, inv):
        if self.occupied:
            raise host.Problem("GPU 已占用")

    def autostart(self, name, state):
        self.guests[name].autostart = state

    def define(self, path):
        self.writes.append(path.name)
        if path.name in self.failures:
            raise host.Problem("define 失败")
        xml = path.read_text()
        name = host.content(host.single(minidom.parseString(xml).documentElement, "name"))
        self.guests[name].xml = xml


class HostTest(unittest.TestCase):
    def setUp(self):
        self.hv = Hypervisor()
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.state = Path(self.tmp.name)
        self.plan = copy.deepcopy(BALANCED)
        self.workloads = self.plan["workloads"]

    def run_apply(self):
        changes = host.preflight(self.hv, self.workloads, INVENTORY)
        return host.apply(self.hv, INVENTORY, self.workloads, changes, self.state)

    def test_switch_cards_preserves_devices_and_metadata(self):
        self.workloads["inference"]["gpus"], self.workloads["training"]["gpus"] = ["B"], ["A"]
        backup = self.run_apply()
        self.assertTrue((backup / "before.json").is_file())
        self.assertFalse((self.state / "pending").exists())
        for name, bdf in [("ai-infer", "0000:81:00.0"), ("ai-train", "0000:41:00.0")]:
            guest = self.hv.stopped(name)
            self.assertTrue(guest.autostart)
            doc = minidom.parseString(guest.xml)
            self.assertEqual(host.device_bdf(doc.getElementsByTagName("hostdev")[0]), bdf)
            self.assertIn(f"/vm/{name}.qcow2", guest.xml)
            self.assertEqual(host.content(doc.getElementsByTagNameNS("urn:company", "note")[0]), "保留")
        # Repeating the operation does not redefine any domain.
        writes = list(self.hv.writes)
        self.run_apply()
        self.assertEqual(self.hv.writes, writes)

    def test_consolidate_to_training_disables_inference_autostart(self):
        self.workloads["inference"].update(gpus=[], vcpus=0, memoryGiB=0)
        self.workloads["training"].update(gpus=["A", "B"], network="training-offline")
        self.run_apply()
        self.assertFalse(self.hv.stopped("ai-infer").autostart)
        self.assertNotIn("hostdev", self.hv.stopped("ai-infer").xml)
        self.assertIn('network="train-off"', self.hv.stopped("ai-train").xml)

    def test_second_define_failure_rolls_back(self):
        before = copy.deepcopy(self.hv.guests)
        self.hv.failures.add("training.after.xml")
        with self.assertRaisesRegex(host.Problem, "已恢复并核对"):
            self.run_apply()
        self.assertEqual(self.hv.guests, before)
        self.assertFalse((self.state / "pending").exists())
        self.assertEqual(self.hv.writes, ["inference.after.xml", "training.after.xml", "inference.before.xml"])

    def test_incomplete_recovery_blocks_new_apply(self):
        self.hv.failures.update(("training.after.xml", "inference.before.xml"))
        with self.assertRaisesRegex(host.Problem, "回滚待人工核实"):
            self.run_apply()
        self.assertTrue((self.state / "pending").exists())
        with self.assertRaisesRegex(host.Problem, "上一次事务未结束"):
            self.run_apply()

    def test_live_guest_or_third_party_assignment_blocks(self):
        self.hv.running.add("ai-train")
        with self.assertRaisesRegex(host.Problem, "仍运行"):
            self.run_apply()
        self.hv.running.clear()
        self.hv.occupied = True
        with self.assertRaisesRegex(host.Problem, "GPU 已占用"):
            self.run_apply()
        self.assertEqual(self.hv.writes, [])

    def test_unknown_devices_and_networks_are_not_overwritten(self):
        guest = self.hv.guests["ai-infer"]
        original = guest.xml
        for bad_xml in (original.replace("0x41", "0x51"), original.replace('network="lan"', 'network="train-dmz"'),
                        original.replace("</devices>", '<interface type="bridge"/></devices>')):
            with self.subTest(xml=bad_xml):
                guest.xml = bad_xml
                with self.assertRaises(host.Problem):
                    self.run_apply()
        self.assertEqual(self.hv.writes, [])

    def test_plan_constraints(self):
        for update in ({"gpus": ["A"]}, {"memoryGiB": 300}, {"vcpus": True}, {"network": "internal"},
                       {"gpus": [], "vcpus": 0}):
            plan = copy.deepcopy(BALANCED)
            plan["workloads"]["training"].update(update)
            with self.subTest(update=update), self.assertRaises(host.Problem):
                host.validate_plan(plan)


if __name__ == "__main__":
    unittest.main()
