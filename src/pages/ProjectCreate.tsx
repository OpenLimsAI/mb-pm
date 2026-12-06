import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ExternalLink, Lock, PencilLine } from 'lucide-react'
import { Button, Card, CardBody } from '../components/ui'

export default function ProjectCreate() {
  const navigate = useNavigate()
  return (
    <div className="p-6 max-w-3xl mx-auto">
      <Link to="/projects" className="inline-flex items-center gap-1 text-xs text-ink-500 hover:text-ink-900 mb-3">
        <ArrowLeft className="w-3 h-3" /> 返回项目列表
      </Link>
      <Card>
        <CardBody className="p-8 space-y-4">
          <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-brand-50 text-brand-700 text-xs font-medium">
            <Lock className="w-3.5 h-3.5" /> 主数据唯一建项治理
          </div>
          <h1 className="text-xl font-semibold text-ink-900">所有项目只能在「主数据管理」模块中创建</h1>
          <div className="text-sm text-ink-700 space-y-2 leading-relaxed">
            <p>1. 项目管理模块不再提供新建入口；请在「主数据管理 → 项目」中新建项目，保存后系统会自动将项目同步至本模块。</p>
            <p>2. 在主数据管理中录入的项目编码、项目名称及治理属性仅可在主数据管理模块中更改，项目管理模块只读展示。</p>
            <p>3. 项目同步到本模块后，请通过项目列表或详情页的<strong>「修改项目」</strong>功能补充负责人、研发产品类型、阶段、预算与三级 WBS 任务树。</p>
          </div>
          <div className="pt-2 flex items-center gap-3 flex-wrap">
            <Button variant="primary" icon={<ExternalLink className="w-4 h-4" />} onClick={() => navigate('/launch/mdm')}>
              前往主数据管理创建项目
            </Button>
            <Button variant="secondary" icon={<PencilLine className="w-4 h-4" />} onClick={() => navigate('/projects')}>
              返回项目列表修改已有项目
            </Button>
          </div>
        </CardBody>
      </Card>
    </div>
  )
}
