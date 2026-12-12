import { 创建元素 } from '../../global/tools/create-element'

/** 在不可见的 iframe 中加载新版本, 用于升级前的预演与启动验证 */
export function 创建隐藏校验框架(地址: string): HTMLIFrameElement {
  let 框架 = 创建元素('iframe', {
    src: 地址,
    title: '升级校验',
    ariaHidden: 'true',
    tabIndex: -1,
    style: { position: 'absolute', width: '1px', height: '1px', border: '0', opacity: '0', pointerEvents: 'none' },
  })
  document.body.appendChild(框架)
  return 框架
}
