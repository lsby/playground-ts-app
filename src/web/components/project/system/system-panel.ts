import { 组件基类 } from '../../../base/base'
import { 纵向tab组件 } from '../../general/tabs/tabs-vertical'
import { 关于组件 } from './about'
import { 通用设置组件 } from './settings-general'

export class 系统设置面板组件 extends 组件基类<{}, {}> {
  static {
    this.注册组件('lsby-system-panel', this)
  }

  protected override 当加载时(): void {
    let 宿主样式 = this.获得宿主样式()
    宿主样式.display = 'block'
    宿主样式.width = '100%'
    宿主样式.height = '100%'
    宿主样式.minHeight = '0'

    let 二级标签页 = new 纵向tab组件({ 路由键: 'subtab', 侧栏宽度: '172px', 侧栏内边距: '14px 12px' })
    二级标签页.添加标签页({ 标签: '通用与外观', 分组: '偏好与配置', 标识: 'general' }, new 通用设置组件())
    二级标签页.添加标签页({ 标签: '关于应用', 分组: '信息与支持', 标识: 'about' }, new 关于组件())

    this.shadow.replaceChildren(二级标签页)
  }
}
