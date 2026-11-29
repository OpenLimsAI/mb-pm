import importlib.util
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

path = Path(__file__).resolve().parents[1] / 'ai-resource-console.py'
spec = importlib.util.spec_from_file_location('hardware_console', path)
console = importlib.util.module_from_spec(spec)
spec.loader.exec_module(console)


class ConsoleConfirmationTests(unittest.TestCase):
    def setUp(self):
        self.console = object.__new__(console.Console)
        self.console.inventory = path.parent
        self.console.lock = threading.Lock()
        self.console.pending = None
        self.operations = []

        def runner(operation, inventory, plan):
            self.operations.append(operation)
            return True, '已核对'

        self.console.runner = runner
        self.plan = {'schemaVersion': 1}

    def test_write_requires_successful_check_for_same_plan_and_is_single_use(self):
        self.assertEqual(self.console.operate('apply', self.plan, None)[0], 409)
        status, reply = self.console.operate('check', self.plan, None)
        self.assertEqual(status, 200)
        ticket = reply['ticket']
        self.assertEqual(self.console.operate('apply', self.plan, ticket)[0], 200)
        self.assertEqual(self.console.operate('apply', self.plan, ticket)[0], 409)
        self.assertEqual(self.operations, ['check', 'check', 'apply'])

    def test_changed_or_expired_preflight_cannot_apply(self):
        ticket = self.console.operate('check', self.plan, None)[1]['ticket']
        self.assertEqual(self.console.operate('apply', {'schemaVersion':2}, ticket)[0], 409)
        with patch.object(console.time, 'monotonic', return_value=0):
            ticket = self.console.operate('check', self.plan, None)[1]['ticket']
        with patch.object(console.time, 'monotonic', return_value=301):
            self.assertEqual(self.console.operate('apply', self.plan, ticket)[0], 409)
        self.assertNotIn('apply', self.operations)

    def test_host_drift_since_preflight(self):
        ticket = self.console.operate('check', self.plan, None)[1]['ticket']
        self.console.runner = lambda *args: (True, '宿主已更改')
        self.assertEqual(self.console.operate('apply', self.plan, ticket)[0], 409)

    def test_failed_check_and_concurrent_writes(self):
        self.console.runner = lambda *args: (False, '两台虚拟机必须先关闭')
        self.assertEqual(self.console.operate('check', self.plan, None)[0], 422)
        self.assertIsNone(self.console.pending)
        with self.console.lock:
            self.assertEqual(self.console.operate('check', self.plan, None)[0], 409)


class HttpBoundaryTests(unittest.TestCase):
    """Exercise HTTP parsing on a socket pair without opening a TCP listener."""

    def post(self, origin, host, token):
        import socket
        from types import SimpleNamespace

        service = SimpleNamespace(server_port=8765, token='local-console-session',
                                  operate=lambda op, plan, ticket: (200, {'message': op}))
        message = (f'POST /host/check HTTP/1.0\r\nHost: {host}\r\nOrigin: {origin}\r\n'
                   f'Authorization: Bearer {token}\r\nContent-Type: application/json\r\n'
                   'Content-Length: 11\r\n\r\n{"plan":{}}')
        client, server = socket.socketpair()
        with client, server:
            client.sendall(message.encode())
            console.Handler(server, ('127.0.0.1', 1), service)
            return client.recv(2048).split(b' ')[1]

    def test_checks_host_origin_and_session(self):
        self.assertEqual(self.post('http://localhost:8765', 'localhost:8765', 'local-console-session'), b'200')
        self.assertEqual(self.post('http://elsewhere', 'localhost:8765', 'local-console-session'), b'403')
        self.assertEqual(self.post('http://elsewhere', 'elsewhere', 'local-console-session'), b'403')
        self.assertEqual(self.post('http://localhost:8765', 'localhost:8765', 'wrong'), b'403')
