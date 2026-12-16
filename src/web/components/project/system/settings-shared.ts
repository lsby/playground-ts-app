import { 创建元素 } from '../../../global/tools/create-element'
import { 创建标准页面布局 } from '../general/page-layout'

export type 系统页面框架选项 = { 标题: string; 副标题: string; 操作区?: HTMLElement[]; 最大宽度?: string }

export function 创建系统页面框架(选项: 系统页面框架选项): {
  样式元素: HTMLStyleElement
  根容器: HTMLDivElement
  内容容器: HTMLDivElement
} {
  let { 样式元素, 根容器, 内容容器 } = 创建标准页面布局(选项)
  return { 样式元素, 根容器, 内容容器 }
}

export function 创建底部操作栏(按钮列表: HTMLElement[], 带分割线: boolean = false): HTMLDivElement {
  return 创建元素('div', {
    style: {
      display: 'flex',
      justifyContent: 'flex-end',
      alignItems: 'center',
      gap: '10px',
      flexWrap: 'wrap',
      paddingTop: 带分割线 ? '14px' : '4px',
      ...(带分割线 ? { marginTop: '16px', borderTop: '1px solid var(--边框颜色)' } : {}),
    },
    children: 按钮列表,
  })
}

export function 创建设置卡片(选项: {
  标题?: string
  描述?: string
  强调?: '默认' | '危险'
  右侧徽章?: HTMLElement
  内容: HTMLElement | HTMLElement[]
}): HTMLElement {
  let 子元素: HTMLElement[] = []
  if (选项.标题 !== undefined) {
    let 标题组 = 创建元素('div', {
      children: [
        创建元素('h2', {
          textContent: 选项.标题,
          style: {
            margin: '0',
            fontSize: '15px',
            fontWeight: '600',
            color: 选项.强调 === '危险' ? 'var(--错误前景, #dc2626)' : 'var(--文字颜色)',
          },
        }),
      ],
    })
    if (选项.描述 !== undefined) {
      标题组.append(
        创建元素('p', {
          textContent: 选项.描述,
          style: { margin: '3px 0 0', fontSize: '12.5px', color: 'var(--次要文字颜色)' },
        }),
      )
    }
    let 头部 = 创建元素('div', {
      style: {
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: '12px',
        marginBottom: '14px',
      },
      children: 选项.右侧徽章 !== undefined ? [标题组, 选项.右侧徽章] : [标题组],
    })
    子元素.push(头部)
  }

  if (Array.isArray(选项.内容)) {
    子元素.push(...选项.内容)
  } else {
    子元素.push(选项.内容)
  }

  return 创建元素('section', {
    style: {
      backgroundColor: 'var(--卡片背景颜色)',
      border: 选项.强调 === '危险' ? '1px solid var(--错误前景, #dc2626)' : '1px solid var(--边框颜色)',
      borderRadius: 'var(--圆角-大)',
      padding: '20px 22px',
      boxShadow: 'var(--浅阴影)',
    },
    children: 子元素,
  })
}
