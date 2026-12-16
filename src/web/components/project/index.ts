import { 组件基类 } from '../../base/base'
import { API管理器 } from '../../global/manager/api-manager'
import { 创建元素 } from '../../global/tools/create-element'
import { 普通按钮 } from '../general/base/base-button'
import { 纵向tab组件 } from '../general/tabs/tabs-vertical'
import { 等待登录校验完成 } from '../process/login-check'
import { 系统设置面板组件 } from './system/system-panel'

type 发出事件类型 = {}
type 监听事件类型 = {}

export class 首页组件 extends 组件基类<发出事件类型, 监听事件类型> {
  static {
    this.注册组件('lsby-index', this)
  }

  protected override async 当加载时(): Promise<void> {
    await 等待登录校验完成()
    let 宿主样式 = this.获得宿主样式()
    宿主样式.display = 'flex'
    宿主样式.flexDirection = 'column'
    宿主样式.width = '100%'
    宿主样式.height = '100vh'
    宿主样式.minHeight = '0'
    宿主样式.backgroundColor = 'var(--面板背景颜色)'
    宿主样式.padding = 'var(--间距-4)'
    宿主样式.boxSizing = 'border-box'

    let 欢迎页 = 创建元素('main', {
      style: {
        width: 'min(960px, calc(100% - 32px))',
        margin: '0 auto',
        padding: 'var(--间距-6) 0',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--间距-4)',
      },
    })
    let 头部 = 创建元素('header', {
      style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--间距-3)' },
    })
    头部.append(
      创建元素('h1', { textContent: '项目首页', style: { margin: '0' } }),
      new 普通按钮({
        文本: '退出登录',
        点击处理函数: async (): Promise<void> => {
          await API管理器.清除token()
          window.location.assign('./login.html')
        },
      }),
    )
    let 内容 = 创建元素('section', {
      style: {
        minHeight: '280px',
        display: 'grid',
        placeItems: 'center',
        padding: 'var(--间距-6)',
        border: '1px dashed var(--边框颜色)',
        borderRadius: 'var(--圆角-大)',
        color: 'var(--次要文字颜色)',
      },
      children: [创建元素('p', { textContent: '在 src/web/components/project/ 中开始编写你的业务页面。' })],
    })
    欢迎页.append(头部, 内容)

    let 标签页 = new 纵向tab组件({ 路由键: 'tab', 侧栏宽度: '132px', 侧栏内边距: '14px 10px' })
    标签页.添加标签页({ 标签: '首页', 标识: 'home' }, 欢迎页)
    标签页.添加标签页({ 标签: '系统', 标识: 'system' }, new 系统设置面板组件())

    let 工作区卡片 = 创建元素('div', {
      style: {
        flex: '1',
        minHeight: '0',
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 'var(--圆角-大)',
        border: '1px solid var(--边框颜色)',
        backgroundColor: 'var(--背景颜色)',
        boxShadow: 'var(--浅阴影)',
        overflow: 'hidden',
      },
      children: [标签页],
    })

    this.shadow.replaceChildren(工作区卡片)
  }
}
