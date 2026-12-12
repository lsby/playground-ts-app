import { type 离线测试引擎, 准备测试页面, 解析地址中的版本, 设置prompt队列 } from './offline-test-page'

// 业务应用 (登录页, 首页) 的操作. 数据标记用 "本机管理员密码": 重设后写进 SQLite, 随槽复制, 回退, 导入, 补丁而变化,
// 用登录是否成功就能在界面上判断当前使用的是哪份数据

export let 初始默认密码 = '123456'

/**
 * 导航到站点根地址. 启动器会把它重定向到当前版本, 页面脚本又可能立刻跳到登录页, Playwright 会报 "被另一次导航打断",
 * 这是预期内的跳转, 忽略它, 由调用方按地址条件等待
 */
export async function 导航到站点根(引擎: 离线测试引擎, 站点根: string): Promise<void> {
  try {
    await 引擎.导航(站点根, { waitUntil: 'domcontentloaded' })
  } catch (错误) {
    if (错误 instanceof Error && /is interrupted by another navigation|net::ERR_ABORTED/u.test(错误.message)) return
    throw 错误
  }
}

/** 首次访问站点根地址: 注册启动器并安装首个版本, 遇到 "未授予持久存储" 的提示就点继续, 直到进入业务版本目录 */
export async function 首次安装并进入应用(
  引擎: 离线测试引擎,
  站点根: string,
  选项: { 已注入脚本?: boolean } = {},
): Promise<void> {
  // 大文件测试自己注入精简的初始化脚本 (不在页面里把下载读成 base64), 不再重复注入完整脚本
  if (选项.已注入脚本 !== true) await 准备测试页面(引擎)
  await 导航到站点根(引擎, 站点根)
  await 引擎.断言
    .poll(
      async (): Promise<boolean> => {
        if (解析地址中的版本(引擎.获得地址()) !== undefined) return true
        let 继续 = 引擎.按角色('button', { name: '继续', exact: true })
        if ((await 继续.count()) === 1) await 继续.click({ timeout: 3000 }).catch((): void => undefined)
        return false
      },
      { timeout: 30000, message: '首次安装后没有进入业务版本', intervals: [300] },
    )
    .toBe(true)
}

/** 进入站点根地址, 等启动器把请求重定向到当前版本的页面 */
export async function 进入当前版本(引擎: 离线测试引擎, 站点根: string, 期望版本?: string): Promise<void> {
  await 导航到站点根(引擎, 站点根)
  await 引擎.断言
    .poll(
      (): string | undefined => {
        let 版本 = 解析地址中的版本(引擎.获得地址())
        return 期望版本 === undefined ? (版本 === undefined ? undefined : 'ok') : 版本
      },
      { timeout: 20000, message: `没有进入业务版本 ${期望版本 ?? ''}`, intervals: [200] },
    )
    .toBe(期望版本 ?? 'ok')
}

async function 等待登录页(引擎: 离线测试引擎, 站点根: string): Promise<void> {
  // 没有登录令牌时, 首页会跳到当前版本的登录页; 已经登录的先退出
  await 进入当前版本(引擎, 站点根)
  await 引擎.断言
    .poll(
      async (): Promise<boolean> => {
        if (引擎.获得地址().includes('/login.html')) return true
        let 退出 = 引擎.按角色('button', { name: '退出登录', exact: true })
        if ((await 退出.count()) === 1) await 退出.click({ timeout: 3000 }).catch((): void => undefined)
        return false
      },
      { timeout: 20000, message: '没有跳到登录页', intervals: [300] },
    )
    .toBe(true)
  await 引擎.验证可见(引擎.按角色('button', { name: '登录', exact: true }), { timeout: 20000 })
}

/** 在登录页重设本机管理员密码 (写入数据库) */
export async function 重设管理员密码(引擎: 离线测试引擎, 新密码: string): Promise<void> {
  let 重设按钮 = 引擎.按角色('button', { name: '重设本机管理员密码', exact: true })
  // 先等登录页就绪: 安装或切换版本后页面可能还在跳转到登录页, 跳转途中写 sessionStorage 会因执行环境销毁而失败
  await 引擎.验证可见(重设按钮, { timeout: 20000 })
  await 设置prompt队列(引擎, [新密码, 新密码])
  await 引擎.点击(重设按钮, { timeout: 10000 })
  await 引擎.验证可见(引擎.定位('lsby-login [role="alert"]:has-text("密码已重设")'), { timeout: 20000 })
}

/** 在登录页提交登录. 登录成功会进入首页 */
export async function 提交登录(引擎: 离线测试引擎, 用户名: string, 密码: string): Promise<void> {
  await 引擎.输入(引擎.按角色('textbox', { name: '用户名', exact: true }), 用户名, { timeout: 10000 })
  await 引擎.输入(引擎.按角色('textbox', { name: '密码', exact: true }), 密码, { timeout: 10000 })
  await 引擎.点击(引擎.按角色('button', { name: '登录', exact: true }), { timeout: 10000 })
}

/** 从站点根进入, 登录并确认进入首页 */
export async function 登录并进入首页(
  引擎: 离线测试引擎,
  站点根: string,
  密码: string,
  用户名: string = 'admin',
): Promise<void> {
  await 等待登录页(引擎, 站点根)
  await 提交登录(引擎, 用户名, 密码)
  await 引擎.验证可见(引擎.按角色('heading', { name: '项目首页', exact: true }), { timeout: 20000 })
}

/** 从站点根进入并尝试登录, 返回登录页上出现的错误提示 (登录失败时) */
export async function 登录并读取错误(
  引擎: 离线测试引擎,
  站点根: string,
  密码: string,
  用户名: string = 'admin',
): Promise<string> {
  await 等待登录页(引擎, 站点根)
  await 提交登录(引擎, 用户名, 密码)
  let 提示 = 引擎.定位('lsby-login [role="alert"]').first()
  await 引擎.断言
    .poll(async (): Promise<boolean> => ((await 提示.textContent()) ?? '').trim() !== '', {
      timeout: 20000,
      message: '登录失败后没有出现错误提示',
    })
    .toBe(true)
  return ((await 提示.textContent()) ?? '').trim()
}

/** 已登录时退出登录, 回到登录页 */
export async function 退出登录(引擎: 离线测试引擎): Promise<void> {
  await 引擎.点击(引擎.按角色('button', { name: '退出登录', exact: true }), { timeout: 10000 })
  await 引擎.断言
    .poll((): boolean => 引擎.获得地址().includes('/login.html'), {
      timeout: 20000,
      message: '退出登录后没有回到登录页',
    })
    .toBe(true)
}

/** 升级页, 恢复页等外壳页面的正文文字 */
export async function 读取外壳页文字(引擎: 离线测试引擎): Promise<string> {
  return await 引擎.定位('main').innerText({ timeout: 10000 })
}

/** 等外壳页面 (升级页, 恢复页) 的正文里出现某段文字, 返回当时的完整正文 */
export async function 等待外壳页文字(引擎: 离线测试引擎, 片段: string, 超时毫秒: number = 60000): Promise<string> {
  let 正文 = ''
  await 引擎.断言
    .poll(
      async (): Promise<boolean> => {
        try {
          正文 = await 读取外壳页文字(引擎)
        } catch {
          return false
        }
        return 正文.includes(片段)
      },
      { timeout: 超时毫秒, message: `页面没有出现文字 "${片段}", 当前正文: ${正文.slice(0, 200)}`, intervals: [300] },
    )
    .toBe(true)
  return 正文
}
