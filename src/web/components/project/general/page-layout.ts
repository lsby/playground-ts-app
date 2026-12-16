import { 获得滚动条样式 } from '../../../global/style/scrollbar'
import { 创建元素 } from '../../../global/tools/create-element'

export type 标准页面布局选项 = {
  标题: string
  副标题: string
  操作区?: HTMLElement[]
  最大宽度?: string
  内容间距?: string
}

export type 标准页面布局结果 = {
  样式元素: HTMLStyleElement
  根容器: HTMLDivElement
  副标题元素: HTMLParagraphElement
  内容容器: HTMLDivElement
}

export function 创建标准页面布局(选项: 标准页面布局选项): 标准页面布局结果 {
  let 最大宽度 = 选项.最大宽度 ?? '100%'
  let 内容间距 = 选项.内容间距 ?? '18px'

  let 样式元素 = 创建元素('style', {
    textContent: `
      ${获得滚动条样式('.app-page-scroll-body')}
      .app-page-root {
        display: flex;
        flex-direction: column;
        height: 100%;
        width: 100%;
        min-width: 0;
        background-color: var(--背景颜色);
        color: var(--文字颜色);
      }
      .app-page-top-bar {
        padding: 18px 28px;
        background-color: var(--卡片背景颜色);
        border-bottom: 1px solid var(--边框颜色);
        flex-shrink: 0;
        box-sizing: border-box;
      }
      .app-page-top-bar-inner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        width: 100%;
        max-width: ${最大宽度};
      }
      .app-page-top-title {
        margin: 0;
        font-size: 17px;
        font-weight: 700;
        color: var(--文字颜色);
      }
      .app-page-top-subtitle {
        margin: 2px 0 0;
        font-size: 12.5px;
        color: var(--次要文字颜色);
      }
      .app-page-top-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .app-page-scroll-body {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 24px 28px 40px;
        box-sizing: border-box;
      }
      .app-page-content-stack {
        display: flex;
        flex-direction: column;
        gap: ${内容间距};
        width: 100%;
        max-width: ${最大宽度};
      }
      @media (max-width: 768px) {
        .app-page-top-bar {
          padding: 14px 16px 14px 56px;
        }
        .app-page-scroll-body {
          padding: 16px 16px 28px;
        }
      }
    `,
  })

  let 副标题元素 = 创建元素('p', { className: 'app-page-top-subtitle', textContent: 选项.副标题 })
  let 操作容器 = 创建元素('div', { className: 'app-page-top-actions' })
  if (选项.操作区 !== undefined) {
    操作容器.append(...选项.操作区)
  }

  let 页头 = 创建元素('header', {
    className: 'app-page-top-bar',
    children: 创建元素('div', {
      className: 'app-page-top-bar-inner',
      children: [
        创建元素('div', {
          children: [创建元素('h1', { className: 'app-page-top-title', textContent: 选项.标题 }), 副标题元素],
        }),
        操作容器,
      ],
    }),
  })

  let 内容容器 = 创建元素('div', { className: 'app-page-content-stack' })
  let 滚动区 = 创建元素('div', { className: 'app-page-scroll-body', children: 内容容器 })
  let 根容器 = 创建元素('div', { className: 'app-page-root', children: [页头, 滚动区] })

  return { 样式元素, 根容器, 副标题元素, 内容容器 }
}
