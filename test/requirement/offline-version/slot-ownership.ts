import { z } from 'zod'
import { 项目标识 } from '../../../src/app/meta-info'
import { 项目短哈希 } from '../../../src/model/offline-version/offline-version'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  等待外壳页文字,
  进入当前版本,
  首次安装并进入应用,
} from '../../requirement-support/offline-version/offline-test-app'
import { 组装站点 } from '../../requirement-support/offline-version/offline-test-build'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import { 在页面求值, 读取框架库 } from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

type 状态 = 离线流程状态

let 本项目前缀 = 项目短哈希(项目标识)
let 十六进制 = (字符: string): string => 字符.repeat(32)
// 同一 origin 上其他项目留下的槽文件: 另一个前缀的新格式, 和没有前缀的旧格式 (无法判断归属)
let 他项目新格式 = `${'f'.repeat(14)}-slot-${十六进制('a')}.db`
let 无前缀旧格式 = `slot-${十六进制('b')}.db`
let 本项目孤立 = `${本项目前缀}-slot-${十六进制('c')}.db`
let 本项目孤立二 = `${本项目前缀}-slot-${十六进制('d')}.db`
// 本项目有槽记录引用的旧格式文件: 用户明确删除该槽时才可以删
let 被引用旧格式 = `slot-${十六进制('e')}.db`
let 被引用槽id = '00000000-0000-4000-8000-00000000000e'

type 库状态 = z.infer<typeof 库状态模式>
let 库状态模式 = z.record(z.string(), z.object({ 存在: z.boolean(), 块数: z.number(), 大小: z.number() }).strict())

function 取引擎(当前状态: 状态): ReturnType<状态['工具']['浏览器']['获得']> {
  return 当前状态.工具.浏览器.获得('用户')
}

/** 在当前 origin 造出带数据的 IndexedDB 库 (结构与 SQLite 的 IndexedDB 存储一致: metadata 和 blocks) */
async function 造槽库(当前状态: 状态, 库名们: string[]): Promise<void> {
  await 在页面求值(
    取引擎(当前状态),
    `async (_元素, 库名们) => {
      for (let 库名 of 库名们) {
        let 库 = await new Promise((完成, 失败) => {
          let 请求 = indexedDB.open(库名)
          请求.onupgradeneeded = () => {
            请求.result.createObjectStore('metadata', { keyPath: 'name' })
            请求.result.createObjectStore('blocks', { keyPath: 'id' })
          }
          请求.onsuccess = () => 完成(请求.result)
          请求.onerror = () => 失败(请求.error)
        })
        await new Promise((完成, 失败) => {
          let 事务 = 库.transaction(['metadata', 'blocks'], 'readwrite')
          事务.objectStore('metadata').put({ name: 库名, fileSize: 8192 })
          事务.objectStore('blocks').put({ id: 0, data: new Uint8Array(4096) })
          事务.objectStore('blocks').put({ id: 1, data: new Uint8Array(4096) })
          事务.oncomplete = () => 完成(true)
          事务.onerror = () => 失败(事务.error)
        })
        库.close()
      }
      return true
    }`,
    z.literal(true),
    库名们,
  )
}

async function 读库状态(当前状态: 状态, 库名们: string[]): Promise<库状态> {
  return await 在页面求值(
    取引擎(当前状态),
    `async (_元素, 库名们) => {
      let 现有 = (await indexedDB.databases()).map((库) => 库.name)
      let 结果 = {}
      for (let 库名 of 库名们) {
        if (现有.includes(库名) === false) { 结果[库名] = { 存在: false, 块数: 0, 大小: 0 }; continue }
        let 库 = await new Promise((完成, 失败) => {
          let 请求 = indexedDB.open(库名)
          请求.onsuccess = () => 完成(请求.result)
          请求.onerror = () => 失败(请求.error)
        })
        let 读 = (表) => new Promise((完成, 失败) => {
          let 请求 = 库.transaction(表, 'readonly').objectStore(表).getAll()
          请求.onsuccess = () => 完成(请求.result)
          请求.onerror = () => 失败(请求.error)
        })
        let 元数据 = await 读('metadata')
        let 块 = await 读('blocks')
        库.close()
        结果[库名] = { 存在: true, 块数: 块.length, 大小: 元数据.reduce((和, 项) => 和 + 项.fileSize, 0) }
      }
      return 结果
    }`,
    库状态模式,
    库名们,
  )
}

/** 往框架库的槽表里直接写一条槽记录 (指向一个 1.0.0 的旧格式文件), 让一键清理有东西可清 */
async function 写入槽记录(当前状态: 状态, 槽id: string, 文件名: string): Promise<void> {
  await 在页面求值(
    取引擎(当前状态),
    `async (_元素, 参数) => {
      let 库 = await new Promise((完成, 失败) => {
        let 请求 = indexedDB.open(参数.库名)
        请求.onsuccess = () => 完成(请求.result)
        请求.onerror = () => 失败(请求.error)
      })
      await new Promise((完成, 失败) => {
        let 事务 = 库.transaction('slots', 'readwrite')
        事务.objectStore('slots').put({ id: 参数.槽id, fileName: 参数.文件名, version: '1.0.0', createdAt: Date.now(), reason: '导入备份' })
        事务.oncomplete = () => 完成(true)
        事务.onerror = () => 失败(事务.error)
      })
      库.close()
      return true
    }`,
    z.literal(true),
    { 库名: `${项目标识}-offline`, 槽id, 文件名 },
  )
}

async function 等待库消失(当前状态: 状态, 库名: string): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.断言
    .poll(async (): Promise<boolean> => (await 读库状态(当前状态, [库名]))[库名]?.存在 === true, {
      timeout: 30000,
      message: `${库名} 没有被清理`,
      intervals: [300],
    })
    .toBe(false)
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 站点 = await 组装站点({ 版本: '1.0.0' })
    let 服务 = await 静态站点服务.启动(站点)
    return { 工具, 服务 }
  },
  名称: '自动清理和一键清理只处理本项目的孤立槽文件',
  标签们: ['浏览器', '清理', '多项目'],
  测试思路:
    '在同一个 origin 上造出另一个项目留下的槽文件 (另一个前缀的新格式, 无前缀的旧格式) 和本项目真正的孤立文件。先刷新业务页面触发启动器的自动清理, 等本项目的孤立文件消失后核对其他文件完好; 再往槽表里写一条指向旧格式文件的槽记录, 在恢复页点一键清理, 核对被记录引用的文件随记录删除, 孤立文件被收走, 其他项目的文件仍然完好。',
  步骤们: [
    离线行为<状态>('安装 1.0.0 并造出其他项目的槽文件与本项目的孤立文件', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址())
      await 造槽库(当前状态, [他项目新格式, 无前缀旧格式, 本项目孤立])
      return 当前状态
    }),
    离线行为<状态>('刷新业务页面触发启动器的自动清理, 等本项目的孤立文件被收走', async (当前状态): Promise<状态> => {
      await 进入当前版本(取引擎(当前状态), 当前状态.服务.根地址(), '1.0.0')
      await 等待库消失(当前状态, 本项目孤立)
      return 当前状态
    }),
    离线观察<状态>('确认自动清理没有动其他项目的文件', async (当前状态, 提交附件): Promise<void> => {
      核对(
        提交附件,
        '其他项目的新格式文件和无前缀旧格式文件原样保留, 本项目孤立文件已删除',
        await 读库状态(当前状态, [他项目新格式, 无前缀旧格式, 本项目孤立]),
        {
          [他项目新格式]: { 存在: true, 块数: 2, 大小: 8192 },
          [无前缀旧格式]: { 存在: true, 块数: 2, 大小: 8192 },
          [本项目孤立]: { 存在: false, 块数: 0, 大小: 0 },
        },
      )
    }),
    离线行为<状态>(
      '再造本项目的孤立文件和一个被槽记录引用的旧格式槽, 在恢复页一键清理',
      async (当前状态): Promise<状态> => {
        let 引擎 = 取引擎(当前状态)
        await 造槽库(当前状态, [本项目孤立二, 被引用旧格式])
        await 写入槽记录(当前状态, 被引用槽id, 被引用旧格式)
        await 引擎.导航(new URL('recovery.html', 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
        await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 20000 })
        await 引擎.点击(引擎.按角色('button', { name: '一键清理所有非当前版本和槽', exact: true }), { timeout: 10000 })
        await 等待外壳页文字(引擎, '一键清理完成', 30000)
        return 当前状态
      },
    ),
    离线观察<状态>(
      '确认一键清理只删本项目的文件, 其他项目的文件完好',
      async (当前状态, 提交附件): Promise<void> => {
        核对(
          提交附件,
          '被记录引用的槽文件随记录删除, 本项目孤立文件被收走, 其他项目的文件完好',
          await 读库状态(当前状态, [他项目新格式, 无前缀旧格式, 本项目孤立二, 被引用旧格式]),
          {
            [他项目新格式]: { 存在: true, 块数: 2, 大小: 8192 },
            [无前缀旧格式]: { 存在: true, 块数: 2, 大小: 8192 },
            [本项目孤立二]: { 存在: false, 块数: 0, 大小: 0 },
            [被引用旧格式]: { 存在: false, 块数: 0, 大小: 0 },
          },
        )
        let 库 = await 读取框架库(取引擎(当前状态))
        核对(
          提交附件,
          '槽记录里只剩当前槽',
          库.槽们.map((槽): string => 槽.reason),
          ['首次安装'],
        )
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['槽文件按项目归属清理']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“自动清理和一键清理只处理本项目的孤立槽文件”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
