import { 安装包扩展名, 补丁文件扩展名, 补丁载荷 } from '../../../model/offline-version/offline-maintenance'
import { 创建元素 } from '../../global/tools/create-element'
import { 格式化文件大小 } from '../../global/tools/format-file-size'
import { 记录维护操作 } from '../offline-maintenance-log'
import { 升级意图存储键, 升级页文件名 } from '../offline-protocol'
import { 离线存储 } from '../offline-store'
import { 失败结果转错误 } from '../offline-version-op'
import { 生成诊断包, 诊断包文件名 } from './diagnostics-flow'
import { 安装包操作名, 安装包预检结果, 安装安装包, 预检安装包 } from './package-flow'
import { 应用补丁, 补丁操作名, 预检补丁 } from './patch-flow'
import { 下载文件, 创建分区, 创建危险按钮, 创建按钮, 创建次要按钮, 创建段落 } from './shell-ui'

// 恢复页里的维护分区: 诊断包, 补丁, 离线安装包, 维护台入口. 恢复页自身的状态通过 恢复页接口 传入

export type 恢复页接口 = {
  存储: 离线存储
  作用域: string
  运行操作: (名称: string, 任务: () => Promise<string | undefined>) => Promise<void>
  显示消息: (文字: string, 出错: boolean, 操作按钮?: HTMLElement[]) => void
  进入维护台: () => void
}

function 读取文本(文件: File): Promise<string> {
  return 文件.text()
}

function 创建代码预览(代码: string): HTMLElement {
  let 展示 = 代码.length > 3000 ? `${代码.slice(0, 3000)}\n...(已截断, 共 ${代码.length} 个字符)` : 代码
  return 创建元素('pre', {
    textContent: 展示,
    style: {
      maxHeight: '240px',
      overflow: 'auto',
      padding: 'var(--间距-2)',
      border: '1px solid var(--边框颜色)',
      borderRadius: 'var(--圆角-中)',
      fontSize: 'var(--字号-小)',
      color: 'var(--文字颜色)',
    },
  })
}

function 创建诊断分区(接口: 恢复页接口): HTMLElement {
  let 附带数据库 = 创建元素('input', { type: 'checkbox' })
  let 导出 = (): void => {
    void 接口.运行操作('导出诊断包', async (): Promise<string> => {
      let { 文本 } = await 生成诊断包({ 附带数据库: 附带数据库.checked }, 接口.作用域)
      let 文件名 = 诊断包文件名()
      let 内容 = new Blob([文本], { type: 'application/json' })
      下载文件(内容, 文件名)
      await 记录维护操作(
        接口.存储,
        '导出诊断包',
        `${文件名}, ${格式化文件大小(内容.size)}, ${附带数据库.checked ? '附带数据库' : '不含数据库'}`,
        true,
      )
      return `已导出 ${文件名} (${格式化文件大小(内容.size)}). ${附带数据库.checked ? '这个文件包含你的数据库内容, 只发给你信任的开发者.' : '文件里不含数据库内容.'}`
    })
  }
  return 创建分区('诊断包', [
    创建段落(
      '导出一个 JSON 文件, 含环境, 版本, 缓存核对结果, 数据库表结构与完整性检查, 运行日志和维护日志, 方便开发者排查问题.',
      true,
    ),
    创建元素('label', {
      children: [
        附带数据库,
        ' 同时附带当前数据库文件 (可能包含个人隐私数据, 只在你愿意把它交给开发者时勾选, 默认不带)',
      ],
      style: { display: 'block', margin: '0 0 var(--间距-2)' },
    }),
    创建次要按钮('导出诊断包', 导出),
  ])
}

function 补丁说明文字(载荷: 补丁载荷, 已应用过: boolean): string {
  return (
    `补丁 ${载荷.patchId} (${载荷.kind === 'sql' ? 'SQL' : 'JS 脚本'}), 签名验证通过.\n` +
    `适用版本: ${载荷.applicable.versions.join(', ')}\n` +
    `说明: ${载荷.description}\n\n` +
    '应用方式: 把当前数据库复制成一个新槽, 在新槽上执行补丁并做完整性检查, 全部通过才切换过去. 任何一步失败都会删除新槽, 当前数据原样保留. 成功后旧槽仍然保留, 可以回退. 切换后需要重新登录, 业务页面会被刷新.' +
    (已应用过 ? '\n\n注意: 维护日志显示这个补丁已经成功应用过, 重复应用可能产生重复修改.' : '')
  )
}

function 创建补丁分区(接口: 恢复页接口): HTMLElement {
  let 选择 = 创建元素('input', {
    type: 'file',
    accept: 补丁文件扩展名,
    onchange: (): void => {
      let 文件 = 选择.files?.[0]
      选择.value = ''
      if (文件 !== undefined) 检查补丁(文件)
    },
  })
  let 检查补丁 = (文件: File): void => {
    void 接口.运行操作('检查补丁', async (): Promise<undefined> => {
      let 预检 = await 预检补丁(await 读取文本(文件), 接口.存储)
      接口.显示消息(补丁说明文字(预检.载荷, 预检.已应用过), false, [
        创建代码预览(预检.载荷.code),
        创建元素('div', {
          style: { display: 'flex', gap: 'var(--间距-2)', marginTop: 'var(--间距-2)', flexWrap: 'wrap' },
          children: [
            创建危险按钮('确认应用补丁', () => 执行补丁(预检.载荷)),
            创建次要按钮('取消', () => 接口.显示消息('已取消, 没有应用补丁', false)),
          ],
        }),
      ])
      return undefined
    })
  }
  let 执行补丁 = (载荷: 补丁载荷): void => {
    void 接口.运行操作(补丁操作名, async (): Promise<undefined> => {
      let 结果 = await 应用补丁(载荷, (文字) => 接口.显示消息(文字, false))
      switch (结果.结果) {
        case '成功':
          接口.显示消息(`补丁应用成功: ${结果.说明}`, false, [
            创建按钮('回到应用', () => location.replace(接口.作用域)),
          ])
          return undefined
        case '被占用':
        case '拒绝':
        case '失败':
          throw 失败结果转错误(结果)
      }
    })
  }
  return 创建分区('应用补丁', [
    创建段落(
      '选择开发者发给你的补丁文件. 只有用本项目签名密钥签发且通过验证的补丁才能在这里应用; 未签名的补丁请在维护台高级模式里自行承担风险运行.',
      true,
    ),
    选择,
  ])
}

function 安装包说明文字(预检: 安装包预检结果): string {
  return (
    `离线安装包: 版本 ${预检.版本}, ${预检.文件数} 个文件, 共 ${格式化文件大小(预检.总大小)}. 签名, 清单, 每个文件的大小和 sha256, 以及与当前站点的匹配都已通过.\n` +
    (预检.是修复
      ? `这个版本已经安装, 本次视为修复: 会把全部文件写入一个新的缓存并核对完整, 再在一个事务里改写登记, 提交后才删除旧缓存 (中途中断也不会破坏现有版本).`
      : `当前版本是 ${预检.当前版本 ?? '无'}, 安装后这个版本会作为历史版本登记, 不会自动切换.`)
  )
}

function 创建安装包分区(接口: 恢复页接口): HTMLElement {
  let 选择 = 创建元素('input', {
    type: 'file',
    accept: 安装包扩展名,
    onchange: (): void => {
      let 文件 = 选择.files?.[0]
      选择.value = ''
      if (文件 !== undefined) 检查安装包(文件)
    },
  })
  let 检查安装包 = (文件: File): void => {
    void 接口.运行操作('校验离线安装包', async (): Promise<undefined> => {
      let 预检 = await 预检安装包(await 文件.arrayBuffer(), 接口.作用域, 接口.存储)
      接口.显示消息(安装包说明文字(预检), false, [
        创建元素('div', {
          style: { display: 'flex', gap: 'var(--间距-2)', marginTop: 'var(--间距-2)', flexWrap: 'wrap' },
          children: [
            创建按钮(预检.是修复 ? '确认修复' : '确认安装', () => 执行安装(预检)),
            创建次要按钮('取消', () => 接口.显示消息('已取消, 没有安装', false)),
          ],
        }),
      ])
      return undefined
    })
  }
  let 执行安装 = (预检: 安装包预检结果): void => {
    void 接口.运行操作(安装包操作名, async (): Promise<undefined> => {
      let 结果 = await 安装安装包(预检, 接口.作用域, (文字) => 接口.显示消息(文字, false))
      switch (结果.结果) {
        case '成功': {
          let 按钮: HTMLElement[] = []
          if (预检.可直接升级 === true) 按钮.push(创建按钮(`现在升级到 ${预检.版本}`, () => 去升级(预检.版本)))
          接口.显示消息(
            `${结果.说明}.${预检.可直接升级 ? ' 这个版本高于当前版本, 可以直接升级 (不需要联网下载).' : ''}`,
            false,
            按钮,
          )
          return undefined
        }
        case '被占用':
        case '失败':
          throw 失败结果转错误(结果)
      }
    })
  }
  let 去升级 = (版本: string): void => {
    // 与业务页面发起升级一样写入一次性意图, 升级页只接受这个意图. 版本已登记, 升级会跳过下载
    sessionStorage.setItem(升级意图存储键, JSON.stringify({ to: 版本, empty: false, at: Date.now() }))
    let 地址 = new URL(升级页文件名, 接口.作用域)
    地址.searchParams.set('to', 版本)
    地址.searchParams.set('empty', '0')
    location.assign(地址)
  }
  return 创建分区('离线安装包', [
    创建段落(
      '服务器连不上时, 选择开发者发给你的离线安装包文件安装新版本, 或修复已损坏的版本缓存. 校验流程与在线安装相同.',
      true,
    ),
    选择,
  ])
}

function 创建维护台分区(接口: 恢复页接口): HTMLElement {
  return 创建分区('本地维护台 (高级)', [
    创建段落(
      '直接读写数据库和框架记录的高级工具, 误操作可能造成数据损坏. 进入前需要手动输入确认文字. 只能在这里点击进入, 任何网址参数都不能打开它.',
      true,
    ),
    创建危险按钮('进入维护台', 接口.进入维护台),
  ])
}

export function 创建维护分区(接口: 恢复页接口): HTMLElement[] {
  return [创建诊断分区(接口), 创建补丁分区(接口), 创建安装包分区(接口), 创建维护台分区(接口)]
}
