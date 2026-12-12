import { 创建元素 } from '../../global/tools/create-element'

// 外壳页面 (引导页, 恢复页) 共用的简单界面元素. 外壳不使用组件框架

export function 创建页面容器(标题文字: string): HTMLElement {
  let 容器 = 创建元素('main', {
    style: {
      maxWidth: '720px',
      margin: '0 auto',
      padding: 'var(--间距-5)',
      fontFamily: 'var(--字体)',
      fontSize: 'var(--字号-正文)',
      lineHeight: 'var(--行高-正文)',
      color: 'var(--文字颜色)',
    },
    children: [
      创建元素('h1', { textContent: 标题文字, style: { fontSize: 'var(--字号-标题)', margin: '0 0 var(--间距-4)' } }),
    ],
  })
  document.body.style.background = 'var(--背景颜色)'
  document.body.appendChild(容器)
  return 容器
}

export function 创建段落(文字: string, 次要: boolean = false): HTMLParagraphElement {
  return 创建元素('p', {
    textContent: 文字,
    style: { margin: '0 0 var(--间距-3)', color: 次要 ? 'var(--次要文字颜色)' : 'var(--文字颜色)' },
  })
}

export function 创建按钮(文字: string, 点击: () => void): HTMLButtonElement {
  return 创建元素('button', {
    type: 'button',
    textContent: 文字,
    onclick: 点击,
    style: {
      height: 'var(--控件高度)',
      padding: '0 var(--间距-4)',
      borderRadius: 'var(--圆角-中)',
      border: '1px solid var(--主色调)',
      background: 'var(--主色调)',
      color: 'var(--主色调文字)',
      cursor: 'pointer',
    },
  })
}

export function 创建次要按钮(文字: string, 点击: () => void): HTMLButtonElement {
  let 按钮 = 创建按钮(文字, 点击)
  按钮.style.background = 'var(--按钮背景)'
  按钮.style.color = 'var(--文字颜色)'
  按钮.style.border = '1px solid var(--边框颜色)'
  return 按钮
}

export function 创建危险按钮(文字: string, 点击: () => void): HTMLButtonElement {
  let 按钮 = 创建按钮(文字, 点击)
  按钮.style.background = 'var(--错误颜色)'
  按钮.style.border = '1px solid var(--错误颜色)'
  return 按钮
}

export function 创建分区(标题文字: string, 内容: Array<HTMLElement | string>): HTMLElement {
  return 创建元素('section', {
    style: { marginBottom: 'var(--间距-5)' },
    children: [
      创建元素('h2', { textContent: 标题文字, style: { fontSize: 'var(--字号-正文)', margin: '0 0 var(--间距-2)' } }),
      ...内容,
    ],
  })
}

export function 创建表格(表头: string[], 行: Array<Array<string | HTMLElement>>): HTMLElement {
  let 单元格样式 = {
    textAlign: 'left',
    padding: 'var(--间距-1) var(--间距-2)',
    borderBottom: '1px solid var(--边框颜色)',
  } as const
  return 创建元素('div', {
    style: { overflowX: 'auto' },
    children: 创建元素('table', {
      style: { borderCollapse: 'collapse', width: '100%', fontSize: 'var(--字号-小)' },
      children: [
        创建元素('thead', {
          children: 创建元素('tr', {
            children: 表头.map((列) => 创建元素('th', { textContent: 列, style: 单元格样式 })),
          }),
        }),
        创建元素('tbody', {
          children: 行.map((单行) =>
            创建元素('tr', {
              children: 单行.map((格) =>
                typeof 格 === 'string'
                  ? 创建元素('td', { textContent: 格, style: 单元格样式 })
                  : 创建元素('td', { children: 格, style: 单元格样式 }),
              ),
            }),
          ),
        }),
      ],
    }),
  })
}

/** 触发浏览器下载一个 Blob */
export function 下载文件(内容: Blob, 文件名: string): void {
  let 地址 = URL.createObjectURL(内容)
  let 链接 = 创建元素('a', { href: 地址, download: 文件名 })
  document.body.appendChild(链接)
  链接.click()
  链接.remove()
  // 给浏览器一点时间开始下载再释放
  setTimeout(() => URL.revokeObjectURL(地址), 60000)
}
