# G6550 V8 硬件资源分配

从工作台 → 功能设置 → 硬件资源分配进入，或在浏览器打开 `public/hardware-allocation/index.html`。工作台入口为 [本地资源分配面板](http://localhost:1234/hardware-allocation/index.html)。普通工作台和文件模式可以规划、保存草稿和导出 JSON。实机操作由安装在 KVM 宿主上的独立管理台或命令行执行。

## 调节参数

- **训练使用双卡**。选择“训练独占”，或将训练的 GPU 数量调到 2。检查 A、B 的新归属和推理暂停提示。切回“均衡分配”恢复训推各一卡。两张 84 GB 卡独立寻址，训练框架需支持分布式训练或模型切分。
- **内网推理**。给推理分配至少一张卡，选择企业内网。将工作台调用端配置到该网络的内网模型网关。若只做隔离评测，可以选择推理隔离网。训练可选离线网，或允许访问下载代理的训练网。
- **CPU 和内存**。两台机器的 vCPU 配额合计最多 88，内存合计最多 480 GiB。规划机型为 96 个物理核、512 GiB，至少预留 8 核、32 GiB。界面显示的是配置配额。vCPU 配额本身不绑定物理核心。
- **保存与交接**。有效草稿存于当前浏览器，导出的 JSON 包含版本号和两个工作负载的参数。保存草稿和导出均不会修改虚拟机。

## 接入 KVM 宿主

在 Linux 管理宿主安装 Python 3、libvirt 和 virsh，保留本仓库的 `scripts/` 和 `public/hardware-allocation/` 目录相对关系。使用受信任、普通用户不可写的安装副本运行特权工具。实际采购的两张 GPU 需支持独立直通。每张卡须有独立的单功能 IOMMU 组。先准备两个持久化 KVM 虚拟机及各自的业务网卡，确认 IOMMU 分组、GPU PCI 地址、管理网独立，备份现有业务数据。有域快照、托管保存状态、额外直通设备或定制 CPU/NUMA 的配置，须按预检回执逐项核对。管理员将可信清单保存为 `/etc/mb-ai/inventory.json`，由 root 持有，禁止普通用户改写。示例地址须替换为现场数据。

```json
{
  "gpus": {"A": "0000:41:00.0", "B": "0000:81:00.0"},
  "domains": {"inference": "ai-infer", "training": "ai-train"},
  "networks": {
    "internal": "ai-internal",
    "inference-isolated": "ai-infer-isolated",
    "training-offline": "ai-train-offline",
    "training-proxy": "ai-train-proxy"
  }
}
```

清单将界面选项映射到已准备好的 libvirt 业务网络。网络管理员应事先落实 VLAN、交换机、防火墙、默认路由和下载代理白名单。将推理切到内网后验证业务端的地址、DNS、TLS 证书与网关路由；训练代理网应拒绝访问生产数据与宿主管理口。若要求物理隔离，使用独立设备。

## 从页面应用到实机

在维护窗口先保存训练检查点、排空推理请求，再有序关闭两台虚拟机。若业务不允许推理中断，先将流量切至已验证的备用服务。应用涉及两台虚拟机的持久定义。宿主工具不会替业务强制关机。

```bash
sudo python3 scripts/ai-resource-console.py --inventory /etc/mb-ai/inventory.json
```

控制台只监听宿主回环地址，默认端口 8765。通过受控管理网的 SSH 转发接入时，在运维电脑使用 `ssh -N -L 8765:127.0.0.1:8765 <运维账号>@<管理地址>`，打开 `http://localhost:8765/hardware-allocation/index.html`。输入宿主终端显示的本次口令，调整参数或导入已导出的配置后点“预检当前方案”。核对回执，再点“应用到宿主机”。修改参数或预检超过五分钟，需要重新预检。工作完成后退出宿主控制台，原口令立即失效。

预检和写入都读取真实宿主。若虚拟机运行、网络未准备好或 PCI 归属不清，按回执处理。操作期间暂停其他会改写或启动受管域的自动化。写入成功后，保存备份目录和回执，只启动分配到 GPU 的虚拟机。核对实际 GPU 数量、CPU、内存和网络，启动服务并从业务入口发起请求。配置为零卡的虚拟机保持关机。遇到写入失败时先核对回滚状态；若恢复未完成，保持业务停机，按备份 XML 和原自动启动设置恢复并核验。

## 命令行执行相同方案

```bash
python3 scripts/ai-resource-host.py plan --plan allocation.json
sudo python3 scripts/ai-resource-host.py check --inventory /etc/mb-ai/inventory.json --plan allocation.json
sudo python3 scripts/ai-resource-host.py apply --inventory /etc/mb-ai/inventory.json --plan allocation.json
```

虚拟机定义格式和操作语义参见 [libvirt Domain XML](https://libvirt.org/formatdomain.html) 与 [virsh 手册](https://libvirt.org/manpages/virsh.html)。
