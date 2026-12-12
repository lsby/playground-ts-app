import { z } from 'zod'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  登录并进入首页,
  等待外壳页文字,
  重设管理员密码,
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

type 状态 = 离线流程状态 & { 当前槽?: 槽信息; 历史槽?: 槽信息; 执行前摘要?: Record<string, string> }
type 槽信息 = { id: string; fileName: string }

let 旧密码 = 'OldPass26!'

function 取引擎(当前状态: 状态): ReturnType<状态['工具']['浏览器']['获得']> {
  return 当前状态.工具.浏览器.获得('用户')
}

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

/** 槽文件在 IndexedDB 里的全部内容 (metadata 与 blocks) 的 sha256, 任何字节变化都会让它变 */
async function 读槽摘要们(当前状态: 状态, 文件名们: string[]): Promise<Record<string, string>> {
  return await 在页面求值(
    取引擎(当前状态),
    `async (_元素, 文件名们) => {
      let 结果 = {}
      for (let 文件名 of 文件名们) {
        let 库 = await new Promise((完成, 失败) => {
          let 请求 = indexedDB.open(文件名)
          请求.onsuccess = () => 完成(请求.result)
          请求.onerror = () => 失败(请求.error)
        })
        let 读 = (表) => new Promise((完成, 失败) => {
          let 请求 = 库.transaction(表, 'readonly').objectStore(表).getAll()
          请求.onsuccess = () => 完成(请求.result)
          请求.onerror = () => 失败(请求.error)
        })
        let 部分们 = []
        let 编码 = new TextEncoder()
        for (let 表 of ['metadata', 'blocks']) {
          for (let 记录 of await 读(表)) {
            for (let 键 of Object.keys(记录).sort()) {
              let 值 = 记录[键]
              if (值 instanceof ArrayBuffer) 部分们.push(new Uint8Array(值))
              else if (ArrayBuffer.isView(值)) 部分们.push(new Uint8Array(值.buffer, 值.byteOffset, 值.byteLength))
              else 部分们.push(编码.encode(表 + ':' + 键 + '=' + JSON.stringify(值)))
            }
          }
        }
        库.close()
        let 总长 = 部分们.reduce((和, 项) => 和 + 项.byteLength, 0)
        let 全部 = new Uint8Array(总长)
        let 位置 = 0
        for (let 项 of 部分们) { 全部.set(项, 位置); 位置 += 项.byteLength }
        let 哈希 = new Uint8Array(await crypto.subtle.digest('SHA-256', 全部))
        结果[文件名] = 总长 + ':' + Array.from(哈希, (字节) => 字节.toString(16).padStart(2, '0')).join('')
      }
      return 结果
    }`,
    z.record(z.string(), z.string()),
    文件名们,
  )
}

async function 打开恢复页(当前状态: 状态): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.导航(new URL('recovery.html', 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
  await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 20000 })
}

async function 进入维护台(当前状态: 状态): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.点击(引擎.按角色('button', { name: '进入维护台', exact: true }), { timeout: 10000 })
  await 引擎.输入(引擎.按角色('textbox'), '我了解风险', { timeout: 10000 })
  await 引擎.点击(引擎.按角色('button', { name: '进入维护台', exact: true }), { timeout: 10000 })
  await 引擎.验证可见(引擎.按角色('button', { name: '写入执行 (先自动快照)', exact: true }), { timeout: 30000 })
}

async function 选择槽(当前状态: 状态, 槽id: string): Promise<void> {
  await 在页面求值(
    取引擎(当前状态),
    `(_元素, 槽id) => {
      let 选择 = Array.from(document.querySelectorAll('select')).find((项) => Array.from(项.options).some((选项) => 选项.value === 槽id))
      if (选择 === undefined) throw new Error('没有包含该槽的选择框')
      选择.value = 槽id
      return 选择.value === 槽id
    }`,
    z.literal(true),
    槽id,
  )
}

async function 失败维护日志数(当前状态: 状态): Promise<number> {
  return (await 读取框架库(取引擎(当前状态))).维护日志们.filter(
    (日志): boolean => 日志.operation === '执行SQL' && 日志.success === false,
  ).length
}

/** 在 SQL 面板输入语句并点只读执行, 等到维护日志多出一条失败记录 */
async function 只读执行并等待失败(当前状态: 状态, SQL: string, 期望失败数: number): Promise<string> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.输入(引擎.定位('textarea'), SQL, { timeout: 10000 })
  await 引擎.点击(引擎.按角色('button', { name: '只读执行', exact: true }), { timeout: 10000 })
  await 引擎.断言
    .poll(async (): Promise<number> => await 失败维护日志数(当前状态), {
      timeout: 30000,
      message: `只读执行没有失败 (期望失败日志 ${期望失败数} 条): ${SQL}`,
      intervals: [300],
    })
    .toBe(期望失败数)
  return await 等待外壳页文字(引擎, '执行失败', 10000)
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 站点 = await 组装站点({ 版本: '1.0.0' })
    let 服务 = await 静态站点服务.启动(站点)
    return { 工具, 服务 }
  },
  名称: '维护台只读执行不能被 SQL 关闭保护, 历史槽数据不变',
  标签们: ['浏览器', '维护台', '安全'],
  测试思路:
    '先在维护台写入一次得到维护快照槽 (历史槽), 记下两个槽数据库文件的内容摘要。选中历史槽点只读执行, 依次输入先关闭 query_only 再删除, UPDATE, DROP TABLE, ATTACH 另一个槽后写入, VACUUM, 核对每条都失败, 两个槽的文件内容摘要不变, 没有新增快照, 维护日志逐条记录失败; 只读 SELECT 仍然成功。',
  步骤们: [
    离线行为<状态>('安装 1.0.0, 设置管理员密码并登录', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址())
      await 重设管理员密码(引擎, 旧密码)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      return 当前状态
    }),
    离线行为<状态>('进入维护台并写入一次, 得到维护快照槽 (历史槽)', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      await 进入维护台(当前状态)
      await 引擎.输入(引擎.定位('textarea'), `UPDATE "user" SET "name" = 'maint-admin' WHERE "name" = 'admin';`, {
        timeout: 10000,
      })
      await 引擎.点击(引擎.按角色('button', { name: '写入执行 (先自动快照)', exact: true }), { timeout: 10000 })
      await 等待外壳页文字(引擎, '执行成功', 30000)
      let 库 = await 读取框架库(引擎)
      let 当前槽 = 库.槽们.find((槽): boolean => 槽.id === 库.指针?.slotId)
      let 历史槽 = 库.槽们.find((槽): boolean => 槽.reason === '维护快照')
      let 当前 = { id: 必需(当前槽, '当前槽').id, fileName: 必需(当前槽, '当前槽').fileName }
      let 历史 = { id: 必需(历史槽, '历史槽').id, fileName: 必需(历史槽, '历史槽').fileName }
      let 摘要 = await 读槽摘要们(当前状态, [当前.fileName, 历史.fileName])
      return { ...当前状态, 当前槽: 当前, 历史槽: 历史, 执行前摘要: 摘要 }
    }),
    离线行为<状态>('选中历史槽, 依次只读执行各种写入语句', async (当前状态, 提交附件): Promise<状态> => {
      let 历史 = 必需(当前状态.历史槽, '历史槽')
      let 当前 = 必需(当前状态.当前槽, '当前槽')
      // SQL 面板的槽列表在面板创建时读取, 切到别的面板再切回来才会包含刚生成的快照槽
      let 引擎 = 取引擎(当前状态)
      await 引擎.点击(引擎.按角色('button', { name: '记录', exact: true }), { timeout: 10000 })
      await 引擎.点击(引擎.按角色('button', { name: 'SQL', exact: true }), { timeout: 10000 })
      await 引擎.验证可见(引擎.按角色('button', { name: '只读执行', exact: true }), { timeout: 10000 })
      await 选择槽(当前状态, 历史.id)
      let 语句们 = [
        `PRAGMA query_only=OFF; DELETE FROM "user";`,
        `UPDATE "user" SET "name" = 'hacked';`,
        `DROP TABLE "user";`,
        `ATTACH DATABASE '${当前.fileName}' AS other; DELETE FROM other."user";`,
        `PRAGMA query_only=OFF; CREATE TABLE injected (x INTEGER);`,
        `VACUUM;`,
      ]
      let 提示们: string[] = []
      for (let [序号, SQL] of 语句们.entries())
        提示们.push(
          `${SQL} => ${(await 只读执行并等待失败(当前状态, SQL, 序号 + 1)).split('\n').find((行): boolean => 行.includes('执行失败')) ?? ''}`,
        )
      提交附件([{ 类型: '文本', 内容: `各语句的执行结果\n${提示们.join('\n')}` }])
      return 当前状态
    }),
    离线观察<状态>(
      '确认槽数据完全不变, 没有生成快照, 维护日志逐条记录失败',
      async (当前状态, 提交附件): Promise<void> => {
        let 历史 = 必需(当前状态.历史槽, '历史槽')
        let 当前 = 必需(当前状态.当前槽, '当前槽')
        核对(
          提交附件,
          '两个槽数据库文件的内容摘要与执行前完全一致',
          await 读槽摘要们(当前状态, [当前.fileName, 历史.fileName]),
          必需(当前状态.执行前摘要, '执行前摘要'),
        )
        let 库 = await 读取框架库(取引擎(当前状态))
        核对(提交附件, '没有新增槽 (只有当前槽和一个维护快照)', 库.槽们.map((槽): string => 槽.reason).sort(), [
          '维护快照',
          '首次安装',
        ])
        核对(
          提交附件,
          '每条只读执行都记录了失败',
          库.维护日志们.filter((日志): boolean => 日志.operation === '执行SQL' && 日志.success === false).length,
          6,
        )
      },
    ),
    离线行为<状态>('只读执行一条 SELECT', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.输入(引擎.定位('textarea'), `SELECT count(*) AS n FROM "user";`, { timeout: 10000 })
      await 引擎.点击(引擎.按角色('button', { name: '只读执行', exact: true }), { timeout: 10000 })
      await 等待外壳页文字(引擎, '执行成功', 30000)
      return 当前状态
    }),
    离线观察<状态>(
      '确认正常的只读查询仍然可用, 历史槽里的数据还在',
      async (当前状态, 提交附件): Promise<void> => {
        let 引擎 = 取引擎(当前状态)
        let 正文 = await 等待外壳页文字(引擎, '结果集 1: 1 行')
        核对(提交附件, '只读查询成功且没有影响行数', /影响 0 行/u.test(正文), true)
        核对(
          提交附件,
          '历史槽的用户表还有数据',
          /\n1\s*\n?/u.test(正文) || /\bn\b[\s\S]*\b[1-9]\d*\b/u.test(正文),
          true,
        )
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['维护台只读执行不可写']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“维护台只读执行不能被 SQL 关闭保护, 历史槽数据不变”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
