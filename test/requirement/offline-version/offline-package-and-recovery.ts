import path from 'node:path'
import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  导航到站点根,
  登录并进入首页,
  等待外壳页文字,
  进入当前版本,
  重设管理员密码,
  首次安装并进入应用,
} from '../../requirement-support/offline-version/offline-test-app'
import {
  构造其他公共路径的版本目录,
  构造离线安装包,
  组装站点,
} from '../../requirement-support/offline-version/offline-test-build'
import {
  核对,
  离线行为,
  离线观察,
  type 离线流程状态,
} from '../../requirement-support/offline-version/offline-test-flow'
import {
  损坏版本缓存里的页面,
  解析地址中的版本,
  读取框架库,
} from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

type 状态 = 离线流程状态 & { 安装包们: { 正确的一点一: Buffer; 路径不匹配的一点一: Buffer }; 旧槽id?: string }

let 旧密码 = 'OldPass26!'
let 安装包文件选择 = 'input[type="file"][accept=".lsbyofp"]'

function 取引擎(当前状态: 状态): ReturnType<状态['工具']['浏览器']['获得']> {
  return 当前状态.工具.浏览器.获得('用户')
}

function 必需<T>(值: T | undefined, 名称: string): T {
  if (值 === undefined) throw new Error(`流程状态缺少 ${名称}`)
  return 值
}

let 业务流程 = new 流程<状态>({
  初始化: async (工具): Promise<状态> => {
    let 一点零 = await 组装站点({ 版本: '1.0.0' })
    let 一点一 = await 组装站点({ 版本: '1.1.0' })
    let 安装包们 = {
      正确的一点一: 构造离线安装包(path.join(一点一, 'v/1.1.0')),
      路径不匹配的一点一: 构造离线安装包(构造其他公共路径的版本目录(一点一, '1.1.0', 'other-path-1.1.0')),
    }
    let 服务 = await 静态站点服务.启动(一点零)
    return { 工具, 服务, 安装包们 }
  },
  名称: '断网时用离线安装包升级, 版本坏掉后从恢复页回退',
  标签们: ['浏览器', '离线', '安装包', '恢复页'],
  测试思路:
    '联网安装 1.0.0 并设置管理员密码后停掉服务器。在恢复页先选公共路径不匹配的安装包核对被拒绝, 再选正确的 1.1.0 安装包安装并 "现在升级", 全程断网。然后把 1.1.0 的缓存页面换成永不启动的空白页, 打开应用等 10 秒弹出启动超时提示, 进入恢复页 (仍然断网) 回退到 1.0.0 的槽, 核对应用恢复且旧数据可登录。',
  步骤们: [
    离线行为<状态>('联网安装 1.0.0 并设置管理员密码', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址())
      await 重设管理员密码(引擎, 旧密码)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      let 库 = await 读取框架库(引擎)
      return { ...当前状态, 旧槽id: 必需(库.指针?.slotId, '当前槽') }
    }),
    离线行为<状态>('服务器断网, 在恢复页选择公共路径不匹配的安装包', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 当前状态.服务.停止()
      await 引擎.导航(new URL('recovery.html', 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
      await 引擎.验证可见(引擎.按角色('heading', { name: '离线安装包', exact: true }), { timeout: 20000 })
      await 引擎
        .定位(安装包文件选择)
        .setInputFiles({
          name: 'other-path-1.1.0.lsbyofp',
          mimeType: 'application/octet-stream',
          buffer: 当前状态.安装包们.路径不匹配的一点一,
        })
      await 等待外壳页文字(引擎, '校验离线安装包失败', 30000)
      return 当前状态
    }),
    离线观察<状态>('确认不匹配的安装包被拒绝且没有登记任何东西', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 等待外壳页文字(引擎, '安装包与当前站点不匹配')
      提交附件([
        {
          类型: '文本',
          内容: `恢复页提示: ${正文.split('\n').find((行): boolean => 行.includes('校验离线安装包失败')) ?? ''}`,
        },
      ])
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '没有登记 1.1.0 也没有它的缓存',
        { 版本们: 库.版本们, 缓存: 库.缓存名们.filter((名): boolean => 名.endsWith('-app-1.1.0')) },
        { 版本们: ['1.0.0'], 缓存: [] },
      )
    }),
    离线行为<状态>('选择正确的 1.1.0 安装包, 安装并现在升级', async (当前状态, 提交附件): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎
        .定位(安装包文件选择)
        .setInputFiles({
          name: 'app-1.1.0.lsbyofp',
          mimeType: 'application/octet-stream',
          buffer: 当前状态.安装包们.正确的一点一,
        })
      await 引擎.点击(引擎.按角色('button', { name: '确认安装', exact: true }), { timeout: 30000 })
      await 引擎.点击(引擎.按角色('button', { name: '现在升级到 1.1.0', exact: true }), { timeout: 60000 })
      提交附件([{ 类型: '文本', 内容: '服务器全程停止, 升级页发现 1.1.0 已登记, 跳过下载, 完全不联网。' }])
      await 引擎.等待地址('**/v/1.1.0/login.html**', { timeout: 90000, waitUntil: 'load' })
      return 当前状态
    }),
    离线观察<状态>('确认断网状态下已升级到 1.1.0 且旧数据随升级复制', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      核对(提交附件, '服务器仍然停止', 当前状态.服务.正在运行(), false)
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '当前指针与版本登记',
        { 指针版本: 库.指针?.version, 版本们: 库.版本们 },
        { 指针版本: '1.1.0', 版本们: ['1.0.0', '1.1.0'] },
      )
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
    }),
    离线行为<状态>('把 1.1.0 的页面缓存换成永不启动的空白页, 打开应用', async (当前状态, 提交附件): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      let 数量 = await 损坏版本缓存里的页面(引擎, '1.1.0', ['index.html', 'login.html'])
      提交附件([
        {
          类型: '文本',
          内容: `决策说明\n把 1.1.0 缓存里的 ${String(数量)} 个入口页换成空白页, 业务脚本不会加载, 因此永远不会报告启动成功。`,
        },
      ])
      核对(提交附件, '被替换的页面数', 数量, 2)
      await 导航到站点根(引擎, 当前状态.服务.根地址())
      return 当前状态
    }),
    离线观察<状态>('确认 10 秒后弹出启动超时提示', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      核对(提交附件, '业务页面是 1.1.0 的空白页', 解析地址中的版本(引擎.获得地址()), '1.1.0')
      await 引擎.验证可见(引擎.按文本('应用启动时间较长', { exact: true }), { timeout: 25000 })
      await 引擎.验证可见(引擎.按角色('button', { name: '进入恢复页', exact: true }), { timeout: 5000 })
    }),
    离线行为<状态>('进入恢复页并回退到 1.0.0 的槽', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.点击(引擎.按角色('button', { name: '进入恢复页', exact: true }), { timeout: 10000 })
      await 引擎.等待地址('**/recovery.html', { timeout: 20000, waitUntil: 'domcontentloaded' })
      let 旧槽简写 = 必需(当前状态.旧槽id, '旧槽id').slice(0, 8)
      let 旧槽行 = 引擎.定位('tr', { hasText: 旧槽简写 })
      await 引擎.点击(旧槽行.getByRole('button', { name: '回退到此槽', exact: true }), { timeout: 20000 })
      // 回退会清除登录令牌, 页面先跳到 1.0.0 首页, 再被登录检查转到登录页; 等到最终的登录页, 避免在跳转途中读取页面
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 60000, waitUntil: 'load' })
      return 当前状态
    }),
    离线观察<状态>(
      '确认断网时应用恢复正常且旧数据可登录',
      async (当前状态, 提交附件): Promise<void> => {
        let 引擎 = 取引擎(当前状态)
        let 库 = await 读取框架库(引擎)
        核对(
          提交附件,
          '回退后的指针',
          { 指针版本: 库.指针?.version, 槽: 库.指针?.slotId === 当前状态.旧槽id },
          { 指针版本: '1.0.0', 槽: true },
        )
        核对(提交附件, '服务器仍然停止', 当前状态.服务.正在运行(), false)
        核对(
          提交附件,
          '运行日志记录了启动超时',
          库.运行日志们.some((日志): boolean => 日志.message.includes('应用启动超过 10 秒仍未报告启动成功')),
          true,
        )
        await 进入当前版本(引擎, 当前状态.服务.根地址(), '1.0.0')
        await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['启动超时与恢复页'], 验收点们['离线安装包']].map((点: 验收点 | undefined): 验收点 => {
    if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
      throw new Error('流程“断网时用离线安装包升级, 版本坏掉后从恢复页回退”引用了无效的验收点')
    return 点
  }),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
