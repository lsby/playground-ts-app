import { 流程, 需求测试, 验收点 } from '../../../src/model/test-requirement'
import {
  登录并读取错误,
  登录并进入首页,
  等待外壳页文字,
  进入当前版本,
  退出登录,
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
import {
  关闭弹窗,
  发起升级,
  发起回退,
  取弹窗版本,
  尝试读取框架库,
  打开占锁弹窗,
  打开弹窗,
  把表格滚到最右,
  解析地址中的版本,
  读取按钮排版,
  读取框架库,
  读取运行锁持有数,
  读取页面状态,
} from '../../requirement-support/offline-version/offline-test-page'
import { 静态站点服务 } from '../../requirement-support/offline-version/offline-test-server'
import { 业务需求, 验收点们 } from './index.requirement'

type 状态 = 离线流程状态 & { 站点们: { 一点零: string; 一点一: string }; 旧槽id?: string; 新槽id?: string }

let 旧密码 = 'OldPass26!'
let 新密码 = 'NewPass26!'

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
    let 服务 = await 静态站点服务.启动(一点零)
    return { 工具, 服务, 站点们: { 一点零, 一点一 } }
  },
  名称: '安装, 离线使用, 升级, 回退并切回',
  标签们: ['浏览器', '离线', '升级', '回退'],
  测试思路:
    '从零安装 1.0.0, 设置并使用管理员密码, 断网后仍能打开和登录; 发布 1.1.0 后确认不会自动升级, 再用两个标签页发起升级, 核对两个页面都切到新版本, 旧版本和旧槽保留, 数据复制到新槽且登录令牌被清除; 在新版本改密码后回退到旧槽核对数据是旧槽的样子, 再从恢复页切回新槽核对新数据仍在。',
  步骤们: [
    离线行为<状态>('首次访问站点并完成安装', async (当前状态): Promise<状态> => {
      let 引擎 = await 当前状态.工具.浏览器.打开('用户')
      await 首次安装并进入应用(引擎, 当前状态.服务.根地址())
      return 当前状态
    }),
    离线观察<状态>('确认安装完成后只有 1.0.0 且被启动器控制', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '当前指针与版本登记',
        { 指针版本: 库.指针?.version, 版本们: 库.版本们 },
        { 指针版本: '1.0.0', 版本们: ['1.0.0'] },
      )
      核对(提交附件, '页面被启动器控制', (await 读取页面状态(引擎)).被启动器控制, true)
    }),
    离线行为<状态>('设置管理员密码并登录', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 进入当前版本(引擎, 当前状态.服务.根地址())
      await 引擎.验证可见(引擎.按角色('button', { name: '重设本机管理员密码', exact: true }), { timeout: 20000 })
      await 重设管理员密码(引擎, 旧密码)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      let 库 = await 读取框架库(引擎)
      return { ...当前状态, 旧槽id: 必需(库.指针?.slotId, '当前槽') }
    }),
    离线行为<状态>('停掉服务器模拟断网, 重新打开应用并在本地登录', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 当前状态.服务.停止()
      await 退出登录(引擎)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      return 当前状态
    }),
    离线观察<状态>('确认断网时应用仍可用', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      核对(提交附件, '服务器处于停止状态', 当前状态.服务.正在运行(), false)
      核对(
        提交附件,
        '断网后仍在 1.0.0 的首页',
        { 版本: 解析地址中的版本(引擎.获得地址()), 页面: 引擎.获得地址().endsWith('/index.html') },
        { 版本: '1.0.0', 页面: true },
      )
      await 引擎.验证可见(引擎.按角色('heading', { name: '项目首页', exact: true }), { timeout: 10000 })
    }),
    离线行为<状态>('服务器恢复并发布 1.1.0, 重新打开应用', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 当前状态.服务.重新启动()
      当前状态.服务.切换站点(当前状态.站点们.一点一)
      await 进入当前版本(引擎, 当前状态.服务.根地址(), '1.0.0')
      return 当前状态
    }),
    离线观察<状态>('确认服务器已是 1.1.0 但没有自动升级', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 服务器版本列表: unknown = await (await fetch(new URL('versions.json', 当前状态.服务.根地址()))).json()
      核对(提交附件, '服务器上的最新版本', 服务器版本列表, { schemaVersion: 1, latest: '1.1.0' })
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '没有自动升级',
        { 指针版本: 库.指针?.version, 版本们: 库.版本们, 页面版本: 解析地址中的版本(引擎.获得地址()) },
        { 指针版本: '1.0.0', 版本们: ['1.0.0'], 页面版本: '1.0.0' },
      )
    }),
    离线行为<状态>('不经应用直接打开带参数的升级页地址', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.导航(new URL('upgrade.html?to=1.1.0&empty=0', 当前状态.服务.根地址()).href, {
        waitUntil: 'domcontentloaded',
      })
      await 等待外壳页文字(引擎, '请从应用内发起升级', 20000)
      return 当前状态
    }),
    离线观察<状态>('确认没有应用发起的确认就不会升级', async (当前状态, 提交附件): Promise<void> => {
      let 库 = await 读取框架库(取引擎(当前状态))
      核对(
        提交附件,
        '升级页拒绝了没有一次性意图的地址',
        { 指针版本: 库.指针?.version, 版本们: 库.版本们, 升级日志: 库.升级日志 },
        { 指针版本: '1.0.0', 版本们: ['1.0.0'], 升级日志: null },
      )
    }),
    离线行为<状态>('打开第二个标签页并在主标签页发起升级', async (当前状态, 提交附件): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 进入当前版本(引擎, 当前状态.服务.根地址(), '1.0.0')
      await 打开弹窗(引擎, '第二个标签页', 当前状态.服务.根地址())
      // 两个标签页都进入业务页面并持有运行锁后再升级
      await 引擎.断言
        .poll(() => 读取运行锁持有数(引擎), { timeout: 30000, message: '两个标签页没有都持有运行锁' })
        .toBe(2)
      提交附件([
        { 类型: '文本', 内容: '决策说明\n用 window.open 打开同源第二个标签页, 它在主标签页跳转到升级页后依然存活。' },
      ])
      await 发起升级(引擎, 当前状态.服务.根地址(), '1.1.0', false)
      await 引擎.等待地址('**/v/1.1.0/login.html**', { timeout: 90000, waitUntil: 'load' })
      return 当前状态
    }),
    离线观察<状态>('确认两个标签页都切到新版本且旧版本和旧槽保留', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.断言
        .poll(() => 取弹窗版本(引擎, '第二个标签页'), { timeout: 30000, message: '第二个标签页没有切到新版本' })
        .toBe('1.1.0')
      核对(提交附件, '主标签页版本', 解析地址中的版本(引擎.获得地址()), '1.1.0')
      let 库 = await 读取框架库(引擎)
      let 旧槽id = 必需(当前状态.旧槽id, '旧槽id')
      核对(
        提交附件,
        '版本登记与槽',
        {
          指针版本: 库.指针?.version,
          新旧槽不同: 库.指针?.slotId !== 旧槽id,
          版本们: 库.版本们,
          槽们: 库.槽们.map((槽): string => `${槽.version}/${槽.reason}`).sort(),
        },
        {
          指针版本: '1.1.0',
          新旧槽不同: true,
          版本们: ['1.0.0', '1.1.0'],
          槽们: ['1.0.0/首次安装', '1.1.0/升级迁移结果'],
        },
      )
      核对(提交附件, '登录令牌已被清除', (await 读取页面状态(引擎)).有登录令牌, false)
    }),
    离线行为<状态>('用旧密码登录新版本', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      let 库 = await 读取框架库(引擎)
      return { ...当前状态, 新槽id: 必需(库.指针?.slotId, '新槽') }
    }),
    离线观察<状态>('确认旧数据已复制到新槽', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.验证可见(引擎.按角色('heading', { name: '项目首页', exact: true }), { timeout: 10000 })
      核对(提交附件, '新版本页面', 解析地址中的版本(引擎.获得地址()), '1.1.0')
    }),
    离线行为<状态>('在新版本改密码, 然后回退到旧槽', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 退出登录(引擎)
      await 重设管理员密码(引擎, 新密码)
      await 发起回退(引擎, 当前状态.服务.根地址(), 必需(当前状态.旧槽id, '旧槽id'))
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 60000, waitUntil: 'load' })
      return 当前状态
    }),
    离线观察<状态>('确认回退后版本和数据都是旧槽的样子', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '回退后的指针与槽',
        {
          指针版本: 库.指针?.version,
          槽: 库.指针?.slotId === 当前状态.旧槽id,
          槽数: 库.槽们.length,
          版本们: 库.版本们,
        },
        { 指针版本: '1.0.0', 槽: true, 槽数: 2, 版本们: ['1.0.0', '1.1.0'] },
      )
      核对(提交附件, '登录令牌被清除', (await 读取页面状态(引擎)).有登录令牌, false)
      let 错误 = await 登录并读取错误(引擎, 当前状态.服务.根地址(), 新密码)
      提交附件([{ 类型: '文本', 内容: `新密码登录被拒绝, 页面提示: ${错误}` }], { 并入上一组: true })
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
    }),
    离线行为<状态>('进入恢复页切回新槽', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      let 新槽简写 = 必需(当前状态.新槽id, '新槽id').slice(0, 8)
      await 引擎.导航(new URL('recovery.html', 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
      let 新槽行 = 引擎.定位('tr', { hasText: 新槽简写 })
      await 引擎.点击(新槽行.getByRole('button', { name: '回退到此槽', exact: true }), { timeout: 20000 })
      await 引擎.等待地址('**/v/1.1.0/login.html**', { timeout: 60000, waitUntil: 'load' })
      return 当前状态
    }),
    离线观察<状态>('确认切回新槽后新数据仍在', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 库 = await 读取框架库(引擎)
      核对(
        提交附件,
        '切回后的指针',
        { 指针版本: 库.指针?.version, 槽: 库.指针?.slotId === 当前状态.新槽id },
        { 指针版本: '1.1.0', 槽: true },
      )
      await 登录并进入首页(引擎, 当前状态.服务.根地址(), 新密码)
      await 引擎.验证可见(引擎.按角色('heading', { name: '项目首页', exact: true }), { timeout: 10000 })
      let 库后 = await 尝试读取框架库(引擎)
      核对(提交附件, '两个槽都保留', 库后?.槽们.length, 2)
    }),
    离线行为<状态>('用手机宽度打开恢复页', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 引擎.设置显示环境({ width: 390, height: 844, colorScheme: 'light', reducedMotion: 'no-preference' })
      await 引擎.导航(new URL('recovery.html', 当前状态.服务.根地址()).href, { waitUntil: 'domcontentloaded' })
      await 引擎.验证可见(引擎.按角色('button', { name: '回退到此槽', exact: true }).first(), { timeout: 20000 })
      return 当前状态
    }),
    离线观察<状态>(
      '确认手机宽度下操作按钮没有被挤成多行, 表格可以横向滚动',
      async (当前状态, 提交附件): Promise<void> => {
        let 引擎 = 取引擎(当前状态)
        let 排版 = await 读取按钮排版(引擎)
        let 版本表 = 引擎.定位('table').first()
        提交附件([
          {
            类型: '图片',
            内容类型: 'image/png',
            内容: (await 引擎.截图()).toString('base64'),
            说明: '手机宽度 (390x844) 的恢复页顶部',
          },
        ])
        await 版本表.scrollIntoViewIfNeeded()
        提交附件([
          {
            类型: '图片',
            内容类型: 'image/png',
            内容: (await 引擎.截图()).toString('base64'),
            说明: '手机宽度 (390x844) 的版本表和槽表',
          },
        ])
        await 把表格滚到最右(引擎)
        提交附件([
          {
            类型: '图片',
            内容类型: 'image/png',
            内容: (await 引擎.截图()).toString('base64'),
            说明: '手机宽度 (390x844) 的版本表和槽表, 表格滚到最右边看操作按钮',
          },
        ])
        提交附件([{ 类型: '文本', 内容: `按钮排版: ${JSON.stringify(排版)}` }], { 并入上一组: true })
        核对(提交附件, '没有按钮文字被挤成多行', 排版.换行的按钮们, [])
        核对(提交附件, '按钮高度不超过单行按钮的高度', 排版.最高 <= 排版.最矮 + 2 && 排版.最高 <= 48, true)
        核对(提交附件, '页面本身没有横向溢出 (超宽的表格在自己的区域里滚动)', 排版.页面横向溢出, false)
        核对(提交附件, '手机宽度下超宽的表格可以在自己的区域里横向滚动', 排版.有表格需要横向滚动, true)
        await 引擎.设置显示环境({ width: 1280, height: 720, colorScheme: 'light', reducedMotion: 'no-preference' })
      },
    ),
    离线行为<状态>('有页面不退出时从恢复页回退', async (当前状态, 提交附件): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 关闭弹窗(引擎, '第二个标签页')
      await 打开弹窗(引擎, '另一个标签页', 当前状态.服务.根地址())
      await 打开占锁弹窗(引擎, '卡住的页面')
      await 引擎.断言
        .poll(() => 读取运行锁持有数(引擎), { timeout: 30000, message: '两个页面没有都持有运行锁' })
        .toBe(2)
      提交附件([
        {
          类型: '文本',
          内容: '决策说明\n恢复页本身不持有运行锁. 另一个标签页是正常的业务页面, 会响应 "请退出" 并释放锁; 卡住的页面持有运行锁但不响应, 所以最后只剩它一个没有退出.',
        },
      ])
      let 旧槽简写 = 必需(当前状态.旧槽id, '旧槽id').slice(0, 8)
      await 引擎.点击(
        引擎
          .定位('tr:has(button:has-text("回退到此槽"))', { hasText: 旧槽简写 })
          .getByRole('button', { name: '回退到此槽', exact: true }),
        { timeout: 20000 },
      )
      await 等待外壳页文字(引擎, '回退失败', 40000)
      return 当前状态
    }),
    离线观察<状态>('确认提示还有几个页面没有退出, 并提供重试', async (当前状态, 提交附件): Promise<void> => {
      let 引擎 = 取引擎(当前状态)
      let 正文 = await 等待外壳页文字(引擎, '请关闭其他标签页')
      提交附件([{ 类型: '文本', 内容: `恢复页提示: ${正文}` }])
      核对(提交附件, '提示里有没有退出的页面数量', 正文.includes('还有 1 个本应用的页面'), true)
      核对(提交附件, '提示说明当前版本和数据没有受到影响', 正文.includes('当前版本和数据没有受到影响'), true)
      await 引擎.验证可见(引擎.按角色('button', { name: '重试', exact: true }), { timeout: 10000 })
      let 库 = await 读取框架库(引擎)
      核对(提交附件, '回退失败后当前版本不变', 库.指针?.version, '1.1.0')
    }),
    离线行为<状态>('关闭其他标签页后点重试', async (当前状态): Promise<状态> => {
      let 引擎 = 取引擎(当前状态)
      await 关闭弹窗(引擎, '卡住的页面')
      await 关闭弹窗(引擎, '另一个标签页')
      await 引擎.点击(引擎.按角色('button', { name: '重试', exact: true }), { timeout: 10000 })
      await 引擎.等待地址('**/v/1.0.0/login.html**', { timeout: 60000, waitUntil: 'load' })
      return 当前状态
    }),
    离线观察<状态>(
      '确认重试后回退成功',
      async (当前状态, 提交附件): Promise<void> => {
        let 引擎 = 取引擎(当前状态)
        let 库 = await 读取框架库(引擎)
        核对(
          提交附件,
          '重试后的指针',
          { 指针版本: 库.指针?.version, 槽: 库.指针?.slotId === 当前状态.旧槽id, 槽数: 库.槽们.length },
          { 指针版本: '1.0.0', 槽: true, 槽数: 2 },
        )
        await 登录并进入首页(引擎, 当前状态.服务.根地址(), 旧密码)
      },
      { 收尾: true },
    ),
  ],
  覆盖验收点们: [验收点们['首次安装离线可用'], 验收点们['升级需确认且保留旧版本'], 验收点们['回退与切回']].map(
    (点: 验收点 | undefined): 验收点 => {
      if (点 instanceof 验收点 === false || 业务需求.包含(点) === false)
        throw new Error('流程“安装, 离线使用, 升级, 回退并切回”引用了无效的验收点')
      return 点
    },
  ),
})

export default class 导出的需求测试 extends 需求测试 {
  public constructor() {
    super([业务需求], [业务流程], { 使用测试服务: false })
  }
}
