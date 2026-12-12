import { 项目标识 } from '../../../src/app/meta-info'
import { 补丁文件模式, type 补丁载荷 } from '../../../src/model/offline-version/offline-maintenance'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import { 解析备份 } from '../../../src/web/offline/offline-backup'
import {
  登录并读取错误,
  登录并进入首页,
  等待外壳页文字,
  进入当前版本,
  退出登录,
  重设管理员密码,
  首次安装并进入应用,
} from '../../requirement-support/offline-version/offline-test-app'
import { 签发测试补丁, 组装站点, 获得攻击者密钥 } from '../../requirement-support/offline-version/offline-test-build'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import { 取下载文件, 解析地址中的版本, 读取框架库 } from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

type 状态 = 离线流程状态 & { 原槽id?: string; 备份?: Buffer }

let 旧密码 = 'OldPass26!'
let 新密码 = 'NewPass26!'
let 备份文件选择 = 'input[type="file"][accept=".offbak"]'
let 补丁文件选择 = 'input[type="file"][accept=".lsbypatch"]'

function 取引擎(当前状态: 状态): ReturnType<状态['工具']['浏览器']['获得']> {
  return 当前状态.工具.浏览器.获得('用户')
}

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

function 补丁载荷(版本们: string[], 说明: string): 补丁载荷 {
  return {
    schemaVersion: 1,
    project: 项目标识,
    patchId: 'offline-test-rename-admin',
    createdAt: 1_700_000_000_000,
    description: 说明,
    applicable: { versions: 版本们, latestMigration: null },
    kind: 'sql',
    code: `UPDATE "user" SET "name" = 'patched-admin' WHERE "name" = 'admin';`,
  }
}

/** 只改载荷里的一段文字, 不动签名: 载荷字节变了, 签名就对不上 */
function 篡改补丁载荷(补丁文本: string): string {
  let 外层 = 补丁文件模式.parse(JSON.parse(补丁文本))
  let 载荷文本 = Buffer.from(外层.payload, 'base64').toString('utf8').replace('patched-admin', 'hacked--admin')
  return JSON.stringify({ ...外层, payload: Buffer.from(载荷文本, 'utf8').toString('base64') })
}

async function 打开恢复页(当前状态: 状态): Promise<void> {
  let 引擎 = 取引擎(当前状态)
  await 引擎.导航(new URL('recovery.html', 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
  await 引擎.验证可见(引擎.按角色('heading', { name: '外部备份', exact: true }), { timeout: 20000 })
}

async function 提交补丁文件(当前状态: 状态, 文件名: string, 内容: string): Promise<void> {
  await 取引擎(当前状态)
    .定位(补丁文件选择)
    .setInputFiles({ name: 文件名, mimeType: 'application/octet-stream', buffer: Buffer.from(内容, 'utf8') })
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 站点 = await 组装站点({ 版本: '1.0.0' })
    let 服务 = await 静态站点服务.启动(站点)
    return { 工具, 服务 }
  },
  名称: '外部备份导出导入与签名补丁',
  标签们: ['浏览器', '备份', '补丁'],
  测试思路:
    '在 1.0.0 设置旧密码后从恢复页导出备份并核对文件头, 再把密码改成新密码, 导入备份得到新槽并切换过去, 核对旧密码能登录; 再导入被改动的备份和非备份文件核对被拒绝。接着应用签名 SQL 补丁核对数据变化和旧槽保留, 并核对载荷被篡改, 被另一把密钥签名和不适用当前版本的补丁都被拒绝。',
  步骤们: [
    离线行为<状态>('安装 1.0.0, 设置旧密码并登录', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址())
      await 重设管理员密码(引擎, 旧密码)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      let 库 = await 读取框架库(引擎)
      return { ...当前状态, 原槽id: 必需(库.指针?.slotId, '当前槽') }
    }),
    离线行为<状态>('在恢复页导出当前槽的备份', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      let 当前槽行 = 引擎.定位('tr', { hasText: 必需(当前状态.原槽id, '原槽id').slice(0, 8) })
      await 引擎.点击(当前槽行.getByRole('button', { name: '导出', exact: true }), { timeout: 20000 })
      await 等待外壳页文字(引擎, '已导出', 30000)
      let 备份 = await 取下载文件(引擎, `${项目标识}-v1.0.0-`)
      return { ...当前状态, 备份 }
    }),
    离线观察<状态>('确认备份文件头记录了版本和迁移名', async (当前状态, 提交附件): Promise<void> => {
      let 备份 = 必需(当前状态.备份, '备份')
      let { 头, 数据库字节 } = await 解析备份(Uint8Array.from(备份).buffer)
      核对(
        提交附件,
        '备份文件头',
        { 版本: 头.version, 迁移: 头.migrations, 项目: 头.project, 有数据: 数据库字节.byteLength > 0 },
        { 版本: '1.0.0', 迁移: ['00000000000000_init'], 项目: 项目标识, 有数据: true },
      )
    }),
    离线行为<状态>('在应用里把管理员密码改成新密码', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 进入当前版本(引擎, 当前状态.服务.根地址(), '1.0.0')
      await 退出登录(引擎)
      await 重设管理员密码(引擎, 新密码)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 新密码)
      return 当前状态
    }),
    离线行为<状态>('在恢复页导入备份并切换到导入的槽', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      await 引擎
        .定位(备份文件选择)
        .setInputFiles({
          name: 'backup.offbak',
          mimeType: 'application/octet-stream',
          buffer: 必需(当前状态.备份, '备份'),
        })
      await 引擎.点击(引擎.按角色('button', { name: '立即切换到导入的数据库', exact: true }), { timeout: 60000 })
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 60000, waitUntil: 'load' })
      return 当前状态
    }),
    离线观察<状态>('确认导入生成新槽并切换, 数据与备份一致', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '导入后的指针与槽',
        {
          槽们: 库.槽们.map((槽): string => `${槽.version}/${槽.reason}`).sort(),
          指针在导入槽: 库.槽们.find((槽): boolean => 槽.id === 库.指针?.slotId)?.reason,
          原槽保留: 库.槽们.some((槽): boolean => 槽.id === 当前状态.原槽id),
        },
        { 槽们: ['1.0.0/导入备份', '1.0.0/首次安装'], 指针在导入槽: '导入备份', 原槽保留: true },
      )
      let 错误 = await 登录并读取错误(引擎, 当前状态.服务.根地址(), 新密码)
      提交附件([{ 类型: '文本', 内容: `新密码在导入的槽里无效, 页面提示: ${错误}` }], { 并入上一组: true })
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
    }),
    离线行为<状态>('导入被改动的备份文件', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      let 损坏 = Buffer.from(必需(当前状态.备份, '备份'))
      损坏[损坏.length - 1] = (损坏[损坏.length - 1] ?? 0) ^ 0xff
      await 引擎
        .定位(备份文件选择)
        .setInputFiles({ name: 'broken.offbak', mimeType: 'application/octet-stream', buffer: 损坏 })
      await 等待外壳页文字(引擎, '导入备份失败', 30000)
      return 当前状态
    }),
    离线观察<状态>('确认损坏的备份被拒绝且没有新增槽', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 等待外壳页文字(引擎, 'sha256 校验失败')
      提交附件([
        {
          类型: '文本',
          内容: `恢复页提示: ${正文.split('\n').find((行): boolean => 行.includes('导入备份失败')) ?? ''}`,
        },
      ])
      核对(提交附件, '槽数量不变', (await 读取框架库(引擎)).槽们.length, 2)
    }),
    离线行为<状态>('导入不是备份的文件', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      await 引擎
        .定位(备份文件选择)
        .setInputFiles({
          name: 'not-a-backup.offbak',
          mimeType: 'application/octet-stream',
          buffer: Buffer.from('this is definitely not a backup file', 'utf8'),
        })
      await 等待外壳页文字(引擎, '不是本框架导出的备份文件', 30000)
      return 当前状态
    }),
    离线观察<状态>('确认非备份文件被拒绝且没有新增槽', async (当前状态, 提交附件): Promise<void> => {
      核对(提交附件, '槽数量不变', (await 读取框架库(取引擎(当前状态))).槽们.length, 2)
    }),
    离线行为<状态>('应用适用于 1.0.0 的签名 SQL 补丁', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      await 提交补丁文件(
        当前状态,
        'rename-admin.lsbypatch',
        签发测试补丁(补丁载荷(['1.0.0'], '把管理员用户名改为 patched-admin')),
      )
      await 等待外壳页文字(引擎, '签名验证通过', 30000)
      await 引擎.点击(引擎.按角色('button', { name: '确认应用补丁', exact: true }), { timeout: 10000 })
      await 引擎.点击(引擎.按角色('button', { name: '回到应用', exact: true }), { timeout: 60000 })
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 60000, waitUntil: 'load' })
      return 当前状态
    }),
    离线观察<状态>('确认补丁生效, 新槽是补丁结果且旧槽保留', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '补丁后的槽',
        {
          槽们: 库.槽们.map((槽): string => `${槽.version}/${槽.reason}`).sort(),
          指针在补丁槽: 库.槽们.find((槽): boolean => 槽.id === 库.指针?.slotId)?.reason,
          补丁已记入维护日志: 库.维护日志们.some(
            (日志): boolean => 日志.operation === '应用补丁' && 日志.success === true,
          ),
        },
        {
          槽们: ['1.0.0/导入备份', '1.0.0/补丁结果', '1.0.0/首次安装'],
          指针在补丁槽: '补丁结果',
          补丁已记入维护日志: true,
        },
      )
      核对(提交附件, '补丁后回到 1.0.0 的页面', 解析地址中的版本(引擎.获得地址()), '1.0.0')
      let 错误 = await 登录并读取错误(引擎, 当前状态.服务.根地址(), 旧密码, 'admin')
      提交附件([{ 类型: '文本', 内容: `原用户名已不存在, 页面提示: ${错误}` }], { 并入上一组: true })
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码, 'patched-admin')
    }),
    离线行为<状态>('提交载荷被篡改的补丁', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      await 提交补丁文件(
        当前状态,
        'tampered.lsbypatch',
        篡改补丁载荷(签发测试补丁(补丁载荷(['1.0.0'], '被篡改的补丁'))),
      )
      await 等待外壳页文字(引擎, '补丁签名验证失败', 30000)
      return 当前状态
    }),
    离线观察<状态>('确认被篡改的补丁被拒绝且数据不变', async (当前状态, 提交附件): Promise<void> => {
      核对(提交附件, '槽数量不变', (await 读取框架库(取引擎(当前状态))).槽们.length, 3)
    }),
    离线行为<状态>('提交被另一把密钥签名的补丁', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      await 提交补丁文件(
        当前状态,
        'forged.lsbypatch',
        签发测试补丁(补丁载荷(['1.0.0'], '伪造的补丁'), 获得攻击者密钥()),
      )
      await 等待外壳页文字(引擎, '补丁签名验证失败', 30000)
      return 当前状态
    }),
    离线观察<状态>('确认被伪造签名的补丁被拒绝且数据不变', async (当前状态, 提交附件): Promise<void> => {
      核对(提交附件, '槽数量不变', (await 读取框架库(取引擎(当前状态))).槽们.length, 3)
    }),
    离线行为<状态>('提交不适用于当前版本的补丁', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 打开恢复页(当前状态)
      await 提交补丁文件(
        当前状态,
        'other-version.lsbypatch',
        签发测试补丁(补丁载荷(['9.9.9'], '只适用于 9.9.9 的补丁')),
      )
      await 等待外壳页文字(引擎, '补丁只适用于版本 9.9.9', 30000)
      return 当前状态
    }),
    离线观察<状态>(
      '确认不适用的补丁被拒绝且数据不变',
      async (当前状态, 提交附件): Promise<void> => {
        let 库 = await 读取框架库(取引擎(当前状态))
        核对(
          提交附件,
          '槽数量不变, 指针仍在补丁结果槽',
          { 槽数: 库.槽们.length, 指针槽: 库.槽们.find((槽): boolean => 槽.id === 库.指针?.slotId)?.reason },
          { 槽数: 3, 指针槽: '补丁结果' },
        )
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['外部备份'], 验收点们['补丁']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“外部备份导出导入与签名补丁”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
