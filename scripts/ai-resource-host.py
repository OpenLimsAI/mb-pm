#!/usr/bin/env python3
"""Apply a G6550 allocation to two existing, stopped, persistent libvirt guests."""
import argparse
import contextlib
import dataclasses
import datetime
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile
from xml.dom import minidom
from xml.parsers.expat import ExpatError

ROLES = ("inference", "training")
ZONES = {"inference": ("internal", "inference-isolated"),
         "training": ("training-offline", "training-proxy")}
STATE = Path("/var/lib/mb-ai-resource")
BDF = re.compile(r"[0-9a-f]{4}:[0-9a-f]{2}:(?:[01][0-9a-f])\.[0-7]")
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,126}")


class Problem(ValueError):
    pass


def require(condition, reason):
    if not condition:
        raise Problem(reason)


def fields(obj, expected, label):
    require(type(obj) is dict and set(obj) == set(expected), f"{label} 字段不符，应含 {', '.join(expected)}")


def unique_obj(pairs):
    result = {}
    for name, value in pairs:
        require(name not in result, f"重复 JSON 字段 {name}")
        result[name] = value
    return result


def load_json(path):
    with path.open("rb") as source:
        data = source.read(65537)
    require(len(data) <= 65536, "JSON 超过 64 KiB")
    return json.loads(data.decode("utf-8"), object_pairs_hook=unique_obj)


def validate_plan(plan):
    fields(plan, ("schemaVersion", "workloads"), "方案")
    require(type(plan["schemaVersion"]) is int and plan["schemaVersion"] == 1, "仅支持 schemaVersion 1")
    workloads = plan["workloads"]
    fields(workloads, ROLES, "workloads")
    cards = []
    for role, config in workloads.items():
        fields(config, ("gpus", "vcpus", "memoryGiB", "network"), role)
        assigned = config["gpus"]
        require(type(assigned) is list and all(gpu in ("A", "B") for gpu in assigned), "可用卡为 A/B")
        cards.extend(assigned)
        require(config["network"] in ZONES[role], f"{role} 所选网络越界")
        for key in ("vcpus", "memoryGiB"):
            count = config[key]
            require(type(count) is int and (count >= 1 if assigned else count == 0),
                    f"{role} 的 {key} 应在分卡时为正整数，暂停时为零")
    require(len(cards) == len(set(cards)), "GPU 分配重复")
    for key, maximum in (("vcpus", 88), ("memoryGiB", 480)):
        require(sum(config[key] for config in workloads.values()) <= maximum, f"{key} 总额超过 {maximum}")
    return workloads


def validate_inventory(inv):
    fields(inv, ("domains", "gpus", "networks"), "清单")
    categories = ((inv["domains"], ROLES, NAME), (inv["gpus"], ("A", "B"), BDF),
                  (inv["networks"], (*ZONES["inference"], *ZONES["training"]), NAME))
    for mapping, keys, pattern in categories:
        fields(mapping, keys, "清单映射")
        require(all(type(v) is str and pattern.fullmatch(v) for v in mapping.values()), "清单名称或 PCI 地址无效")
        require(len(set(mapping.values())) == len(keys), "清单映射指向重复的主机资源")


def trusted_path(path, directory=False):
    # Resolve neither symlinks nor '..' through an untrusted writable directory.
    path = path.absolute()
    require(".." not in path.parts, "可信路径不得包含 ..")
    for component in (*reversed(path.parents), path):
        info = component.lstat()
        is_dir = directory or component != path
        require((stat.S_ISDIR if is_dir else stat.S_ISREG)(info.st_mode)
                and info.st_uid == 0 and not info.st_mode & 0o022,
                f"需要 root 持有且不可由组或其他人写入的{'目录' if is_dir else '文件'} {component}")
    return path


def children(element, tag):
    return [child for child in element.childNodes if child.nodeType == child.ELEMENT_NODE and child.tagName == tag]


def single(element, tag):
    nodes = children(element, tag)
    require(len(nodes) == 1, f"预期恰好一个 XML 元素 {tag}")
    return nodes[0]


def content(node):
    return "".join(child.data for child in node.childNodes if child.nodeType == child.TEXT_NODE).strip()


def replace_text(node, value):
    while node.firstChild:
        node.removeChild(node.firstChild)
    node.appendChild(node.ownerDocument.createTextNode(str(value)))


def memory_kib(node):
    factors = {"b": 1 / 1024, "bytes": 1 / 1024, "KiB": 1, "k": 1, "KB": 1000 / 1024,
               "MiB": 1024, "M": 1024, "GiB": 1024**2, "G": 1024**2,
               "MB": 10**6 / 1024, "GB": 10**9 / 1024, "": 1}
    unit = node.getAttribute("unit")
    require(unit in factors, f"不支持内存单位 {unit}")
    return int(content(node)) * factors[unit]


def pci_address(address):
    try:
        parts = [int(address.getAttribute(name), 16) for name in ("domain", "bus", "slot", "function")]
    except ValueError as exc:
        raise Problem("PCI 地址字段不完整") from exc
    return "%04x:%02x:%02x.%x" % tuple(parts)


def device_bdf(device):
    return pci_address(single(single(device, "source"), "address"))


@dataclasses.dataclass
class Domain:
    xml: str
    autostart: bool


@dataclasses.dataclass
class Change:
    name: str
    before: Domain
    after_xml: str
    autostart: bool
    summary: str


def proposed(name, role, old, config, inv):
    doc = minidom.parseString(old.xml)
    root = doc.documentElement
    require(root.tagName == "domain" and root.getAttribute("type") == "kvm"
            and content(single(root, "name")) == name, "受管域必须为清单中预建的 KVM 虚拟机")
    require(not doc.getElementsByTagNameNS("http://libvirt.org/schemas/domain/qemu/1.0", "*"),
            "受管域包含自定义 QEMU 参数，需人工核对")
    devices = single(root, "devices")
    interface = single(devices, "interface")
    source = single(interface, "source")
    current_net = source.getAttribute("network")
    require(not any(children(interface, tag) for tag in ("vlan", "virtualport", "portForward", "backend")),
            f"{name} 的业务网卡存在独立 VLAN、虚拟端口或后端配置，需人工核对")
    require(interface.getAttribute("type") == "network" and set(source.attributes.keys()) == {"network"}
            and current_net in [inv["networks"][zone] for zone in ZONES[role]],
            f"{name} 需仅挂载本区清单内的标准 libvirt network 接口")
    require(not children(devices, "memory"), f"{name} 含独立内存设备，请人工核对")
    gpu_keys = {bdf: key for key, bdf in inv["gpus"].items()}
    existing = {}
    for device in children(devices, "hostdev"):
        require(device.getAttribute("type") == "pci" and device.getAttribute("mode") == "subsystem"
                and device.getAttribute("managed") == "yes", f"{name} 有额外或非标准直通设备")
        address = device_bdf(device)
        require(address in gpu_keys and gpu_keys[address] not in existing, f"{name} 有未知或重复 PCI 设备")
        existing[gpu_keys[address]] = device
    assigned = config["gpus"]
    for gpu, device in existing.items():
        if gpu not in assigned:
            devices.removeChild(device)
    for gpu in assigned:
        if gpu not in existing:
            domain, bus, slot, function = re.split("[:.]", inv["gpus"][gpu])
            fragment = minidom.parseString(
                f'<hostdev mode="subsystem" type="pci" managed="yes"><source>'
                f'<address domain="0x{domain}" bus="0x{bus}" slot="0x{slot}" function="0x{function}"/>'
                '</source></hostdev>')
            devices.appendChild(doc.importNode(fragment.documentElement, True))

    vcpu = single(root, "vcpu")
    memory = single(root, "memory")
    current = children(root, "currentMemory")
    require(len(current) <= 1, "存在多个 currentMemory")
    old_cpus = int(vcpu.getAttribute("current") or content(vcpu))
    old_memory = memory_kib(current[0] if current else memory) / (1024**2)
    if assigned:
        requested_cpus = config["vcpus"]
        requested_mem = config["memoryGiB"]
        cpus_changed = requested_cpus != old_cpus or requested_cpus != int(content(vcpu))
        mem_changed = requested_mem != old_memory or memory_kib(memory) != requested_mem * 1024**2
        cpu_nodes = children(root, "cpu")
        has_numa = any(children(cpu, "numa") for cpu in cpu_nodes)
        if cpus_changed:
            require(not has_numa and not any(children(root, tag) for tag in ("vcpus", "cputune")),
                    f"{name} 使用定制 CPU/NUMA 分配，需人工调整")
            for cpu in cpu_nodes:
                for topology in children(cpu, "topology"):
                    divisor = 1
                    for key in ("sockets", "dies", "clusters", "threads"):
                        divisor *= int(topology.getAttribute(key) or "1")
                    require(divisor > 0 and requested_cpus % divisor == 0, f"{name} 的 vCPU 与现有 CPU 拓扑不符")
                    topology.setAttribute("cores", str(requested_cpus // divisor))
            replace_text(vcpu, requested_cpus)
            if vcpu.hasAttribute("current"):
                vcpu.setAttribute("current", str(requested_cpus))
        if mem_changed:
            require(not has_numa and not children(root, "maxMemory") and not children(root, "memtune"),
                    f"{name} 使用定制内存/NUMA 分配，需人工调整")
            for item in [memory, *current]:
                item.setAttribute("unit", "KiB")
                replace_text(item, requested_mem * 1024**2)
    target_net = inv["networks"][config["network"]]
    source.setAttribute("network", target_net)
    desired_auto = bool(assigned) and old.autostart
    summary = (f"{name}  卡 {'+'.join(sorted(existing)) or '无'} → {'+'.join(assigned) or '无'}；"
               f"vCPU {old_cpus} → {config['vcpus']}；内存 {old_memory:g} → {config['memoryGiB']} GiB；"
               f"网络 {current_net} → {target_net}；自启 {'开' if desired_auto else '关'}")
    if not assigned:
        summary += "（暂停。关机域保留原 CPU/内存定义，运行配额为零）"
    return Change(name, old, doc.toxml(), desired_auto, summary)


class Host:
    def call(self, *args):
        result = subprocess.run(["/usr/bin/virsh", "--connect", "qemu:///system", *args],
                                capture_output=True, encoding="utf-8", timeout=45, check=False,
                                env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C"})
        if result.returncode:
            raise Problem(f"virsh {args[0]} 失败。{result.stderr.strip()[:600]}")
        return result.stdout

    def info(self, key):
        return dict(line.split(":", 1) for line in self.call("dominfo", key).splitlines() if ":" in line)

    def stopped(self, key):
        info = self.info(key)
        require(info.get("Persistent", "").strip() == "yes", f"{key} 不是持久虚拟机")
        require(info.get("State", "").strip() == "shut off" and info.get("Managed save", "").strip() == "no",
                f"{key} 需要在维护窗口人工正常关机，并处理保存状态")
        require(not self.call("snapshot-list", key, "--name").strip(), f"{key} 有域快照，可能恢复旧设备，请人工核对")
        auto = info.get("Autostart", "").strip()
        require(auto in ("yes", "no", "enable", "disable", "enabled", "disabled"), f"{key} 自启状态未知")
        return Domain(self.call("dumpxml", key, "--inactive", "--security-info"), auto in ("yes", "enable", "enabled"))

    def check_other_guests(self, inv):
        forbidden = set(inv["gpus"].values())
        for uuid in self.call("list", "--all", "--uuid").split():
            info = self.info(uuid)
            if info["Name"].strip() in inv["domains"].values():
                continue
            xmls = [self.call("dumpxml", uuid)]
            if info["Persistent"].strip() == "yes":
                xmls.append(self.call("dumpxml", uuid, "--inactive"))
            if info.get("Managed save", "").strip() == "yes":
                xmls.append(self.call("managedsave-dumpxml", uuid))
            for xml in xmls:
                doc = minidom.parseString(xml)
                devices = single(doc.documentElement, "devices")
                for tag in ("hostdev", "interface"):
                    for device in children(devices, tag):
                        for src in children(device, "source"):
                            for address in children(src, "address"):
                                if address.hasAttribute("slot") and address.hasAttribute("domain"):
                                    require(pci_address(address) not in forbidden,
                                            f"清单 GPU 已由其他虚拟机 {info['Name'].strip()} 占用")
                for arg in doc.getElementsByTagNameNS("http://libvirt.org/schemas/domain/qemu/1.0", "arg"):
                    value = arg.getAttribute("value").lower()
                    require("vfio" not in value and not any(bdf in value or bdf[5:] in value for bdf in forbidden),
                            f"{info['Name'].strip()} 有需人工核实的自定义直通参数")

    def check_hardware(self, inv, workloads):
        for address in inv["gpus"].values():
            dev = Path("/sys/bus/pci/devices") / address
            require((dev / "vendor").read_text().strip().lower() == "0x10de"
                    and (dev / "class").read_text().strip().lower()[:6] in ("0x0300", "0x0302"),
                    f"{address} 不是 NVIDIA GPU")
            virtual_functions = dev / "sriov_numvfs"
            require(not virtual_functions.exists() or int(virtual_functions.read_text()) == 0,
                    f"{address} 已启用虚拟功能，需人工核实并释放整卡")
            require(not any(address in mdev.resolve().parts for mdev in Path("/sys/bus/mdev/devices").glob("*")),
                    f"{address} 已创建 mdev 虚拟设备，需人工核实并释放整卡")
            members = {p.name for p in (dev / "iommu_group/devices").iterdir()}
            require(members == {address}, f"{address} 需要独立的单功能 IOMMU 组，当前组包含 {sorted(members)}")
        cpus = set()
        for cpu in Path("/sys/devices/system/cpu").glob("cpu[0-9]*"):
            if (cpu / "online").exists() and (cpu / "online").read_text().strip() == "0":
                continue
            topology = cpu / "topology"
            cpus.add(((topology / "physical_package_id").read_text().strip(), (topology / "core_id").read_text().strip()))
        require(sum(v["vcpus"] for v in workloads.values()) <= len(cpus) - 8, "现场 CPU 容量不足以保留 8 个物理核")
        memory = re.search(r"^MemTotal:\s+(\d+) kB$", Path("/proc/meminfo").read_text(), re.M)
        require(memory and sum(v["memoryGiB"] for v in workloads.values()) + 32 <= int(memory[1]) / 1024**2,
                "现场内存容量不足以保留 32 GiB")

    def check_networks(self, inv, workloads):
        bridges = set()
        for role, config in workloads.items():
            zone = config["network"]
            name = inv["networks"][zone]
            info = dict(line.split(":", 1) for line in self.call("net-info", name).splitlines() if ":" in line)
            require(all(info.get(key, "").strip() == "yes" for key in ("Active", "Persistent")),
                    f"{name} 需为活动且持久的网络")
            for flags in ([], ["--inactive"]):
                root = minidom.parseString(self.call("net-dumpxml", name, *flags)).documentElement
                if zone in ("training-offline", "inference-isolated"):
                    require(not children(root, "forward"), f"{name} 需要使用无 forward 的隔离 libvirt 网络")
                bridge = single(root, "bridge").getAttribute("name")
                require(bridge and bridge not in bridges, "两区业务网络需要使用不同网桥")
                if not flags:
                    current_bridge = bridge
                else:
                    require(bridge == current_bridge, f"{name} 活动与持久网桥不一致")
            bridges.add(current_bridge)

    def define(self, xml_path):
        self.call("define", str(xml_path), "--validate")

    def autostart(self, name, enable):
        self.call("autostart", name, *([] if enable else ["--disable"]))


def preflight(host, workloads, inv):
    host.check_hardware(inv, workloads)
    host.check_networks(inv, workloads)
    host.check_other_guests(inv)
    changes = []
    present = set()
    for role in ROLES:
        name = inv["domains"][role]
        old = host.stopped(name)
        change = proposed(name, role, old, workloads[role], inv)
        devices = single(minidom.parseString(old.xml).documentElement, "devices")
        addresses = {device_bdf(dev) for dev in children(devices, "hostdev")}
        require(not addresses.intersection(present), "两台关机域已定义了相同的 GPU，请先核查原配置")
        present.update(addresses)
        changes.append(change)
    return changes


def sync_dir(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def durable_file(path, data):
    with path.open("x", encoding="utf-8") as writer:
        writer.write(data)
        writer.flush()
        os.fsync(writer.fileno())
    sync_dir(path.parent)


@contextlib.contextmanager
def exclusive(state):
    state.mkdir(mode=0o700, exist_ok=True)
    trusted_path(state, directory=True)
    with (state / "execution.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as exc:
            raise Problem("已有操作员在预检或应用") from exc
        ensure_clean(state)
        yield


def ensure_clean(state):
    marker = state / "pending"
    if marker.exists():
        raise Problem(f"上一次事务未结束。保持维护窗口并按备份核实恢复；事务记录 {marker}，备份 {marker.read_text()}")


def same_xml(left, right):
    return minidom.parseString(left).toxml() == minidom.parseString(right).toxml()


def apply(host, inv, workloads, changes, state):
    ensure_clean(state)
    backups = state / "backups"
    backups.mkdir(mode=0o700, exist_ok=True)
    sync_dir(state)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ-")
    backup = Path(tempfile.mkdtemp(prefix=stamp, dir=backups))
    sync_dir(backups)
    prior = {}
    for role, item in zip(ROLES, changes):
        durable_file(backup / f"{role}.before.xml", item.before.xml)
        durable_file(backup / f"{role}.after.xml", item.after_xml)
        prior[role] = {"domain": item.name, "autostart": item.before.autostart}
    durable_file(backup / "before.json", json.dumps(prior, ensure_ascii=False, indent=2))
    for item in changes:
        require(host.stopped(item.name) == item.before, f"{item.name} 预检后被更改，重新预检")
    host.check_other_guests(inv)
    if all(same_xml(item.before.xml, item.after_xml) and item.before.autostart == item.autostart
           for item in changes):
        return backup
    marker = state / "pending"
    durable_file(marker, str(backup))
    touched = []
    definition_attempts = set()
    observed_writes = {}
    try:
        # Disable autostart before introducing interim persistent device mappings.
        for role, item in zip(ROLES, changes):
            touched.append((role, item))
            if item.before.autostart:
                host.autostart(item.name, False)
        for role, item in touched:
            now = host.stopped(item.name)
            require(now.xml == item.before.xml and not now.autostart, f"{item.name} 配置发生并发修改")
            if not same_xml(item.before.xml, item.after_xml):
                definition_attempts.add(role)
                host.define(backup / f"{role}.after.xml")
                observed_writes[role] = host.stopped(item.name).xml
        for role, item in touched:
            now = host.stopped(item.name)
            require(now.xml == observed_writes.get(role, item.before.xml), f"{item.name} 持久配置发生并发修改")
            checked = proposed(item.name, role, now, workloads[role], inv)
            require(same_xml(now.xml, checked.after_xml), f"{item.name} 写后核对不一致")
        for role, item in touched:
            if item.autostart:
                host.autostart(item.name, True)
            require(host.stopped(item.name).autostart == item.autostart, f"{item.name} 自启写后核对失败")
    except Exception as exc:
        failures = []
        for role, item in reversed(touched):
            try:
                current = host.stopped(item.name)
                if not same_xml(current.xml, item.before.xml):
                    require(role in definition_attempts and current.xml == observed_writes.get(role, current.xml),
                            f"{item.name} 出现其他管理端修改，请人工核实")
                    host.define(backup / f"{role}.before.xml")
                if host.stopped(item.name).autostart != item.before.autostart:
                    host.autostart(item.name, item.before.autostart)
                restored = host.stopped(item.name)
                require(same_xml(restored.xml, item.before.xml) and restored.autostart == item.before.autostart,
                        f"{item.name} 回滚核对失败")
            except Exception as rollback_error:
                failures.append(str(rollback_error))
        if failures:
            raise Problem(f"应用失败，回滚待人工核实。备份 {backup}。{' / '.join(failures)}") from exc
        marker.unlink()
        sync_dir(state)
        raise Problem(f"应用失败，已恢复并核对原配置。备份 {backup}。{exc}") from exc
    marker.unlink()
    sync_dir(state)
    return backup


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("plan", "check", "apply"))
    parser.add_argument("--plan", type=Path, required=True)
    parser.add_argument("--inventory", type=Path)
    args = parser.parse_args()
    workloads = validate_plan(load_json(args.plan))
    if args.action == "plan":
        print("离线方案通过校验。")
        print(json.dumps(workloads, ensure_ascii=False, indent=2))
        return
    require(sys.platform.startswith("linux") and os.geteuid() == 0, "真实宿主操作须在 Linux KVM 宿主以 root 执行")
    require(args.inventory is not None, "真实宿主操作需要 --inventory")
    inv = load_json(trusted_path(args.inventory))
    validate_inventory(inv)
    os.umask(0o077)
    host = Host()
    with exclusive(STATE):
        changes = preflight(host, workloads, inv)
        for item in changes:
            print(item.summary)
        if args.action == "apply":
            print(f"配置已写入并复核。备份 {apply(host, inv, workloads, changes, STATE)}")
            print("两域仍关机。请人工启动有卡的工作负载并验收实际资源及网络。")
        else:
            print("预检通过。维护窗口仅允许本工具修改受管域，应用时将重新预检。")


if __name__ == "__main__":
    try:
        main()
    except (Problem, ValueError, KeyError, OSError, ExpatError, RecursionError, subprocess.SubprocessError) as err:
        sys.exit(f"操作未完成。{err}")
