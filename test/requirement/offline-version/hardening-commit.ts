import { z } from 'zod'
import { 读取迁移列表 } from '../../../scripts/public/offline/build-offline'
import { 项目标识 } from '../../../src/app/meta-info'
import type { 补丁载荷 } from '../../../src/model/offline-version/offline-maintenance'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  登录并进入首页,
  等待外壳页文字,
  进入当前版本,
  重设管理员密码,
  首次安装并进入应用,
} from '../../requirement-support/offline-version/offline-test-app'
import { 创建临时目录, type 持久浏览器 } from '../../requirement-support/offline-version/offline-test-browser'
import {
  构造无迁移列表站点,
  签发测试补丁,
  组装站点,
} from '../../requirement-support/offline-version/offline-test-build'
import { 启动浏览器, 种子密码, 读取现场 } from '../../requirement-support/offline-version/offline-test-crash'
import { 提交测试补丁 } from '../../requirement-support/offline-version/offline-test-crash-scenarios'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import {
  打开恢复页,
  构造备份文件,
  等待条件,
  读取令牌状态,
} from '../../requirement-support/offline-version/offline-test-hardening'
import { 在页面求值, 读取框架库 } from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

// 离线版本框架加固后的需求流程: 提交边界 (补丁提交之后的收尾失败), 备份与补丁按迁移链校验.
// 用持久化的浏览器目录, 方便注入存储故障和读取框架库

let 备份文件选择 = 'input[type="file"][accept=".offbak"]'
let 补丁文件选择 = 'input[type="file"][accept=".lsbypatch"]'

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

function 有效验收点们(...点们: Array<验收点 | undefined>): 验收点[] {
  return 点们.map((点): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false) throw new Error('加固流程引用了无效的验收点')
    return 点
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// 流程 2: 提交边界 (补丁提交后收尾失败) 与按迁移链校验备份
// ---------------------------------------------------------------------------------------------------------------------

type 补丁状态 = 离线流程状态 & { 站点: string; 浏览器?: 持久浏览器; 事实: Map<string, unknown> }

function 补丁载荷(参数: { 说明: string; 最新迁移: string | null }): 补丁载荷 {
  return {
    schemaVersion: 1,
    project: 项目标识,
    patchId: `hardening-${参数.说明}`,
    createdAt: 1_700_000_000_000,
    description: 参数.说明,
    applicable: { versions: ['1.0.0'], latestMigration: 参数.最新迁移 },
    kind: 'sql',
    code: `UPDATE "user" SET "name" = 'patched-admin' WHERE "name" = 'admin';`,
  }
}

async function 选择备份(浏览器: 持久浏览器, 根: string, 内容: Buffer): Promise<void> {
  await 打开恢复页(浏览器, 根)
  await 浏览器.引擎
    .定位(备份文件选择)
    .setInputFiles({ name: 'hardening.offbak', mimeType: 'application/octet-stream', buffer: 内容 })
}

async function 读取槽数量与孤立数(浏览器: 持久浏览器): Promise<{ 槽数: number; 孤立槽库数: number }> {
  let 现场 = await 读取现场(浏览器)
  let 已引用 = new Set(
    现场.库.槽们.map((槽): string => (槽.fileName.endsWith('.db') ? 槽.fileName : `${槽.fileName}.db`)),
  )
  return { 槽数: 现场.库.槽们.length, 孤立槽库数: 现场.槽库们.filter((名): boolean => 已引用.has(名) === false).length }
}

let 提交边界流程 = new 流程<补丁状态>({
  初始化: async (工具): Promise<补丁状态> => {
    let 站点 = await 组装站点({ 版本: '1.0.0' })
    let 服务 = await 静态站点服务.启动(站点)
    return { 工具, 服务, 站点, 事实: new Map() }
  },
  名称: '提交之后的收尾失败不删新槽, 备份按迁移链校验',
  标签们: ['浏览器', '补丁', '备份', '迁移'],
  测试思路:
    '安装 1.0.0 并登录。往页面注入存储故障 (清除登录令牌的 localStorage.removeItem 抛 SecurityError), 应用签名补丁: 提交事务成功后令牌清除失败, 核对补丁仍成功, 指针指向补丁结果槽且数据库文件还在, 维护日志记下了收尾失败; 去掉故障后重新打开应用, 旧令牌被代数检查清除, 补丁后的数据可登录。再用 node:sqlite 构造三份备份: 迁移名字典序小于最新迁移但不在迁移链里, 迁移名在链里但校验和不对, 迁移名和校验和都与迁移链一致, 依次导入, 核对前两份被拒绝且不留残留, 第三份成功。补丁的迁移条件改用迁移列表判断: 匹配的通过预检, 不匹配的被拒绝。',
  步骤们: [
    离线行为<补丁状态>('安装 1.0.0, 设置密码并登录', async (当前状态): Promise<补丁状态> => {
      let 浏览器 = await 启动浏览器(创建临时目录('hardening-patch'), '加固: 补丁提交边界', { 带钩子: false })
      当前状态.浏览器 = 浏览器
      let 根 = 当前状态.服务.根地址()
      await 首次安装并进入应用(浏览器.引擎, 根, { 已注入脚本: true })
      await 重设管理员密码(浏览器.引擎, 种子密码)
      await 登录并进入首页(浏览器.引擎, 根, 种子密码)
      return 当前状态
    }),
    离线行为<补丁状态>('注入令牌清除故障, 在恢复页应用补丁', async (当前状态, 提交附件): Promise<补丁状态> => {
      let 浏览器 = 必需(当前状态.浏览器, '浏览器')
      let 引擎 = 浏览器.引擎
      await 在页面求值(
        引擎,
        `() => { sessionStorage.setItem('offline-test-fail-token-clear', '1'); return true }`,
        z.literal(true),
      )
      await 提交测试补丁(浏览器, 当前状态.服务.根地址())
      await 引擎.验证可见(引擎.按角色('button', { name: '回到应用', exact: true }), { timeout: 60_000 })
      当前状态.事实.set('补丁页面文字', await 等待外壳页文字(引擎, '补丁', 10_000))
      let 现场 = await 读取现场(浏览器)
      let 库 = 现场.库
      let 当前槽 = 库.槽们.find((槽): boolean => 槽.id === 库.指针?.slotId)
      当前状态.事实.set('补丁后', {
        指针槽原因: 当前槽?.reason ?? null,
        槽们: 库.槽们.map((槽): string => `${槽.version}/${槽.reason}`).sort(),
        槽文件还在:
          当前槽 !== undefined &&
          现场.槽库们.includes(当前槽.fileName.endsWith('.db') ? 当前槽.fileName : `${当前槽.fileName}.db`),
        收尾失败已记录: 库.维护日志们.some(
          (日志): boolean =>
            日志.operation === '应用补丁' && 日志.success === true && 日志.detail.includes('清除本机登录令牌失败'),
        ),
        补丁失败日志: 库.维护日志们.filter((日志): boolean => 日志.operation === '应用补丁' && 日志.success === false)
          .length,
      })
      提交附件([
        {
          类型: '文本',
          内容: '决策说明\n故障注入点是 localStorage.removeItem (清除登录令牌), 它在提交事务成功之后才会执行。',
        },
      ])
      return 当前状态
    }),
    离线观察<补丁状态>(
      '确认补丁成功, 新槽仍是当前槽且文件还在, 收尾失败只记了日志',
      async (当前状态, 提交附件): Promise<void> => {
        核对(提交附件, '补丁后的槽与日志', 当前状态.事实.get('补丁后'), {
          指针槽原因: '补丁结果',
          槽们: ['1.0.0/补丁结果', '1.0.0/首次安装'],
          槽文件还在: true,
          收尾失败已记录: true,
          补丁失败日志: 0,
        })
      },
    ),
    离线行为<补丁状态>('去掉故障, 重新打开应用并用补丁后的数据登录', async (当前状态, 提交附件): Promise<补丁状态> => {
      let 浏览器 = 必需(当前状态.浏览器, '浏览器')
      let 引擎 = 浏览器.引擎
      let 根 = 当前状态.服务.根地址()
      await 在页面求值(
        引擎,
        `() => { sessionStorage.removeItem('offline-test-fail-token-clear'); return true }`,
        z.literal(true),
      )
      await 进入当前版本(引擎, 根, '1.0.0')
      await 等待条件(
        '旧令牌被代数检查清除, 页面回到登录页',
        (): Promise<boolean> => Promise.resolve(引擎.获得地址().includes('/login.html')),
        30_000,
      )
      当前状态.事实.set('重开后令牌', await 读取令牌状态(引擎))
      await 登录并进入首页(引擎, 根, 种子密码, 'patched-admin')
      当前状态.事实.set('已用补丁后数据登录', true)
      提交附件([{ 类型: '文本', 内容: '用补丁改过的用户名 patched-admin 登录成功' }])
      return 当前状态
    }),
    离线观察<补丁状态>('确认旧令牌被清除且补丁结果槽的数据可用', async (当前状态, 提交附件): Promise<void> => {
      核对(提交附件, '重新打开后旧令牌已被清除', 当前状态.事实.get('重开后令牌'), { 有令牌: false, 代数: null })
      核对(提交附件, '补丁结果槽可正常登录', 当前状态.事实.get('已用补丁后数据登录'), true)
    }),
    离线行为<补丁状态>(
      '补丁的迁移条件: 匹配的通过预检, 不匹配的被拒绝',
      async (当前状态, 提交附件): Promise<补丁状态> => {
        let 浏览器 = 必需(当前状态.浏览器, '浏览器')
        let 引擎 = 浏览器.引擎
        let 根 = 当前状态.服务.根地址()
        let 最新迁移 = 读取迁移列表().at(-1)?.name
        if (最新迁移 === undefined) throw new Error('没有迁移')
        await 打开恢复页(浏览器, 根)
        await 引擎
          .定位(补丁文件选择)
          .setInputFiles({
            name: 'migration-ok.lsbypatch',
            mimeType: 'application/octet-stream',
            buffer: Buffer.from(签发测试补丁(补丁载荷({ 说明: '迁移条件匹配', 最新迁移 })), 'utf8'),
          })
        await 等待外壳页文字(引擎, '签名验证通过', 30_000)
        await 打开恢复页(浏览器, 根)
        await 引擎
          .定位(补丁文件选择)
          .setInputFiles({
            name: 'migration-bad.lsbypatch',
            mimeType: 'application/octet-stream',
            buffer: Buffer.from(
              签发测试补丁(补丁载荷({ 说明: '迁移条件不匹配', 最新迁移: '00000000000000_not_the_latest' })),
              'utf8',
            ),
          })
        当前状态.事实.set('不匹配的补丁提示', await 等待外壳页文字(引擎, '补丁要求最新迁移为', 30_000))
        提交附件([{ 类型: '文本', 内容: `最新迁移 (取自版本清单的迁移列表): ${最新迁移}` }])
        return 当前状态
      },
    ),
    离线观察<补丁状态>('确认迁移条件按迁移列表判断', async (当前状态, 提交附件): Promise<void> => {
      let 文字 = z.string().parse(当前状态.事实.get('不匹配的补丁提示'))
      核对(
        提交附件,
        '不匹配的补丁提示里带着条件与实际最新迁移',
        文字.includes('00000000000000_not_the_latest') && 文字.includes('当前是 00000000000000_init'),
        true,
      )
    }),
    离线行为<补丁状态>(
      '导入含有不在迁移链里的迁移的备份 (名称字典序小于最新迁移)',
      async (当前状态, 提交附件): Promise<补丁状态> => {
        let 浏览器 = 必需(当前状态.浏览器, '浏览器')
        let 根 = 当前状态.服务.根地址()
        let 链 = 读取迁移列表()
        let 前 = await 读取槽数量与孤立数(浏览器)
        // 名称 "00000000000000_a_branch" 的字典序小于 "00000000000000_init", 旧实现只比较字符串大小, 会放行它
        let 备份 = await 构造备份文件('1.0.0', [
          { name: '00000000000000_a_branch', checksum: 'a'.repeat(64) },
          ...链.map((项) => ({ name: 项.name, checksum: 项.checksum })),
        ])
        await 选择备份(浏览器, 根, 备份)
        当前状态.事实.set('分支备份提示', await 等待外壳页文字(浏览器.引擎, '不认识的迁移', 30_000))
        当前状态.事实.set('分支备份前后', { 前, 后: await 读取槽数量与孤立数(浏览器) })
        提交附件([
          {
            类型: '文本',
            内容: `备份的迁移名: 00000000000000_a_branch (字典序小于最新迁移 00000000000000_init, 但不在迁移链里), 00000000000000_init`,
          },
        ])
        return 当前状态
      },
    ),
    离线观察<补丁状态>('确认被拒绝, 没有新增槽也没有残留数据库文件', async (当前状态, 提交附件): Promise<void> => {
      let 前后 = z
        .object({
          前: z.object({ 槽数: z.number(), 孤立槽库数: z.number() }),
          后: z.object({ 槽数: z.number(), 孤立槽库数: z.number() }),
        })
        .parse(当前状态.事实.get('分支备份前后'))
      核对(提交附件, '槽数与孤立文件数不变', 前后.后, { 槽数: 前后.前.槽数, 孤立槽库数: 0 })
      核对(
        提交附件,
        '拒绝原因指向不认识的迁移',
        z.string().parse(当前状态.事实.get('分支备份提示')).includes('00000000000000_a_branch'),
        true,
      )
    }),
    离线行为<补丁状态>('导入迁移名在链里但校验和不一致的备份', async (当前状态, 提交附件): Promise<补丁状态> => {
      let 浏览器 = 必需(当前状态.浏览器, '浏览器')
      let 根 = 当前状态.服务.根地址()
      let 链 = 读取迁移列表()
      let 前 = await 读取槽数量与孤立数(浏览器)
      let 备份 = await 构造备份文件(
        '1.0.0',
        链.map((项, 序号) => ({ name: 项.name, checksum: 序号 === 0 ? 'b'.repeat(64) : 项.checksum })),
      )
      await 选择备份(浏览器, 根, 备份)
      当前状态.事实.set('校验和备份提示', await 等待外壳页文字(浏览器.引擎, '校验和不一致', 30_000))
      当前状态.事实.set('校验和备份前后', { 前, 后: await 读取槽数量与孤立数(浏览器) })
      提交附件([{ 类型: '文本', 内容: '迁移名正确, 校验和被改成全 b' }])
      return 当前状态
    }),
    离线观察<补丁状态>('确认导入失败, 新导入的数据库文件被清理', async (当前状态, 提交附件): Promise<void> => {
      let 前后 = z
        .object({
          前: z.object({ 槽数: z.number(), 孤立槽库数: z.number() }),
          后: z.object({ 槽数: z.number(), 孤立槽库数: z.number() }),
        })
        .parse(当前状态.事实.get('校验和备份前后'))
      核对(提交附件, '槽数与孤立文件数不变', 前后.后, { 槽数: 前后.前.槽数, 孤立槽库数: 0 })
    }),
    离线行为<补丁状态>('导入迁移名和校验和都与迁移链一致的备份', async (当前状态, 提交附件): Promise<补丁状态> => {
      let 浏览器 = 必需(当前状态.浏览器, '浏览器')
      let 根 = 当前状态.服务.根地址()
      let 链 = 读取迁移列表()
      let 前 = await 读取槽数量与孤立数(浏览器)
      let 备份 = await 构造备份文件(
        '1.0.0',
        链.map((项) => ({ name: 项.name, checksum: 项.checksum })),
      )
      await 选择备份(浏览器, 根, 备份)
      await 等待外壳页文字(浏览器.引擎, '导入完成', 30_000)
      当前状态.事实.set('合法备份前后', { 前, 后: await 读取槽数量与孤立数(浏览器) })
      提交附件([{ 类型: '文本', 内容: '迁移记录与版本清单的迁移列表完全一致' }])
      return 当前状态
    }),
    离线观察<补丁状态>(
      '确认合法备份导入成功, 新增了一个槽',
      async (当前状态, 提交附件): Promise<void> => {
        let 前后 = z
          .object({
            前: z.object({ 槽数: z.number(), 孤立槽库数: z.number() }),
            后: z.object({ 槽数: z.number(), 孤立槽库数: z.number() }),
          })
          .parse(当前状态.事实.get('合法备份前后'))
        核对(提交附件, '槽数 +1, 没有孤立文件', 前后.后, { 槽数: 前后.前.槽数 + 1, 孤立槽库数: 0 })
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: 有效验收点们(验收点们['提交后收尾失败不影响结果'], 验收点们['备份按迁移链校验']),
})

// ---------------------------------------------------------------------------------------------------------------------
// 流程 3: 旧版本清单没有迁移列表时, 导入备份和要求迁移条件的补丁一律拒绝
// ---------------------------------------------------------------------------------------------------------------------

let 旧清单流程 = new 流程<补丁状态>({
  初始化: async (工具): Promise<补丁状态> => {
    let 新站点 = await 组装站点({ 版本: '1.0.0' })
    // 去掉迁移列表并重新签名的 1.0.0: 模拟旧启动器时代构建的版本
    let 站点 = await 构造无迁移列表站点(新站点, '1.0.0', 'no-migration-list-1.0.0')
    let 服务 = await 静态站点服务.启动(站点)
    return { 工具, 服务, 站点, 事实: new Map() }
  },
  名称: '清单没有迁移列表的旧版本拒绝导入备份和迁移条件补丁',
  标签们: ['浏览器', '备份', '补丁', '迁移'],
  测试思路:
    '用一份去掉 migrations 字段并重新签名的 1.0.0 站点安装 (清单契约里迁移列表是可选的, 安装成功)。然后导入一份迁移名与校验和都正确的备份, 核对被拒绝并提示 "过旧, 无法校验迁移", 没有新增槽; 再提交要求最新迁移的补丁, 同样被拒绝。这是明确的失败, 不是用 latestMigration 兜底。',
  步骤们: [
    离线行为<补丁状态>('用没有迁移列表的 1.0.0 安装, 设置密码并登录', async (当前状态, 提交附件): Promise<补丁状态> => {
      let 浏览器 = await 启动浏览器(创建临时目录('hardening-old'), '加固: 旧清单', { 带钩子: false })
      当前状态.浏览器 = 浏览器
      let 根 = 当前状态.服务.根地址()
      await 首次安装并进入应用(浏览器.引擎, 根, { 已注入脚本: true })
      await 重设管理员密码(浏览器.引擎, 种子密码)
      await 登录并进入首页(浏览器.引擎, 根, 种子密码)
      let 库 = await 读取框架库(浏览器.引擎)
      提交附件([{ 类型: '文本', 内容: `安装成功, 版本登记 ${JSON.stringify(库.版本们)}` }])
      return 当前状态
    }),
    离线行为<补丁状态>('导入迁移名和校验和都正确的备份', async (当前状态, 提交附件): Promise<补丁状态> => {
      let 浏览器 = 必需(当前状态.浏览器, '浏览器')
      let 根 = 当前状态.服务.根地址()
      let 前 = await 读取槽数量与孤立数(浏览器)
      let 备份 = await 构造备份文件(
        '1.0.0',
        读取迁移列表().map((项) => ({ name: 项.name, checksum: 项.checksum })),
      )
      await 选择备份(浏览器, 根, 备份)
      当前状态.事实.set('旧清单备份提示', await 等待外壳页文字(浏览器.引擎, '无法校验迁移', 30_000))
      当前状态.事实.set('旧清单备份前后', { 前, 后: await 读取槽数量与孤立数(浏览器) })
      提交附件([{ 类型: '文本', 内容: '备份本身是合法的, 被拒绝的原因只是目标版本的清单没有迁移列表' }])
      return 当前状态
    }),
    离线观察<补丁状态>('确认被拒绝并提示版本过旧, 没有新增槽', async (当前状态, 提交附件): Promise<void> => {
      let 前后 = z
        .object({
          前: z.object({ 槽数: z.number(), 孤立槽库数: z.number() }),
          后: z.object({ 槽数: z.number(), 孤立槽库数: z.number() }),
        })
        .parse(当前状态.事实.get('旧清单备份前后'))
      核对(提交附件, '槽数与孤立文件数不变', 前后.后, { 槽数: 前后.前.槽数, 孤立槽库数: 0 })
      核对(提交附件, '提示版本过旧', z.string().parse(当前状态.事实.get('旧清单备份提示')).includes('过旧'), true)
    }),
    离线行为<补丁状态>('提交要求最新迁移的补丁', async (当前状态, 提交附件): Promise<补丁状态> => {
      let 浏览器 = 必需(当前状态.浏览器, '浏览器')
      let 引擎 = 浏览器.引擎
      await 打开恢复页(浏览器, 当前状态.服务.根地址())
      await 引擎
        .定位(补丁文件选择)
        .setInputFiles({
          name: 'migration.lsbypatch',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from(
            签发测试补丁(补丁载荷({ 说明: '要求迁移条件', 最新迁移: '00000000000000_init' })),
            'utf8',
          ),
        })
      当前状态.事实.set('旧清单补丁提示', await 等待外壳页文字(引擎, '无法校验迁移', 30_000))
      提交附件([{ 类型: '文本', 内容: '补丁的 applicable.latestMigration 非 null' }])
      return 当前状态
    }),
    离线观察<补丁状态>(
      '确认迁移条件补丁被拒绝',
      async (当前状态, 提交附件): Promise<void> => {
        核对(提交附件, '提示版本过旧', z.string().parse(当前状态.事实.get('旧清单补丁提示')).includes('过旧'), true)
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: 有效验收点们(验收点们['备份按迁移链校验']),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [提交边界流程, 旧清单流程], { 使用测试服务: false })
  }
}
