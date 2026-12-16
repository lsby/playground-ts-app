import { 获得环境变量 } from '../../../../global/env/env'
import { 组件基类 } from '../../../base/base'
import { API管理器 } from '../../../global/manager/api-manager'
import { 显示对话框, 显示确认对话框 } from '../../../global/manager/dialog-manager'
import { 主题管理器 } from '../../../global/manager/theme-manager'
import { 成功提示 } from '../../../global/manager/toast-manager'
import { 创建元素 } from '../../../global/tools/create-element'
import { 主要按钮, 危险按钮 } from '../../general/base/base-button'
import { 表单 } from '../../general/form/form'
import { 复选框 } from '../../general/form/form-checkbox'
import { 单选框组 } from '../../general/form/form-radio-group'
import { 创建底部操作栏, 创建系统页面框架, 创建设置卡片 } from './settings-shared'

type 系统配置表单数据 = { enable_register: boolean; enable_get_interface_type: boolean }
type 用户配置表单数据 = { theme: '系统' | '亮色' | '暗色' }

export class 通用设置组件 extends 组件基类<{}, {}> {
  static {
    this.注册组件('lsby-settings-general', this)
  }

  private 用户信息?: { id: string; name: string; is_admin: boolean }
  private 系统配置表单?: 表单<系统配置表单数据>
  private 用户配置表单?: 表单<用户配置表单数据>

  protected override async 当加载时(): Promise<void> {
    this.获得宿主样式().display = 'block'
    this.获得宿主样式().height = '100%'
    this.获得宿主样式().width = '100%'

    let 结果 = await API管理器.请求postJson('/api/user/get-user-info', {}, { 信号: this.渲染信号 })
    if (结果.status !== 'success') return
    this.用户信息 = 结果.data

    let { 样式元素, 根容器, 内容容器 } = 创建系统页面框架({
      标题: '通用与外观',
      副标题: '管理界面主题模式与系统基础选项',
    })

    let 用户表单 = new 表单<用户配置表单数据>({
      项列表: [
        { 键: 'theme', 组件: new 单选框组({ 选项列表: ['系统', '亮色', '暗色'], 方向: '横', 标签: '主题' }), 宽度: 1 },
      ],
      元素样式: { gridTemplateColumns: '1fr' },
    })
    this.用户配置表单 = 用户表单

    let 用户保存按钮 = new 主要按钮({
      文本: '保存更改',
      点击处理函数: async (): Promise<void> => await this.保存用户配置(),
    })

    内容容器.append(
      创建设置卡片({
        标题: '界面外观',
        描述: '选择应用主题配色方案',
        内容: [用户表单, 创建底部操作栏([用户保存按钮], true)],
      }),
    )

    if (this.用户信息.is_admin === true) {
      let 系统表单 = new 表单<系统配置表单数据>({
        项列表: [
          { 键: 'enable_register', 组件: new 复选框({ 标签: '启用注册' }), 宽度: 1 },
          { 键: 'enable_get_interface_type', 组件: new 复选框({ 标签: '启用获取接口类型' }), 宽度: 1 },
        ],
        元素样式: { gridTemplateColumns: '1fr' },
      })
      this.系统配置表单 = 系统表单

      let 系统保存按钮 = new 主要按钮({
        文本: '保存系统配置',
        点击处理函数: async (): Promise<void> => await this.保存系统配置(),
      })

      内容容器.append(
        创建设置卡片({
          标题: '系统开关',
          描述: '管理员级别的全局开关控制',
          内容: [系统表单, 创建底部操作栏([系统保存按钮], true)],
        }),
      )

      let 重置按钮 = new 危险按钮({
        文本: '彻底重置并初始化',
        点击处理函数: async (): Promise<void> => {
          let 确认 = await 显示确认对话框(
            '【严重警告】此操作将清空数据库所有业务数据并恢复至初始状态，且不可逆！确认继续吗？',
          )
          if (确认 !== true) return
          if (获得环境变量().BUILD_TARGET === 'pure-frontend') {
            await API管理器.重置纯前端数据库()
            await API管理器.清除token()
            await 显示对话框('本机数据库已彻底清除并重新初始化。请在登录页重设管理员密码后登录。')
            window.location.href = './login.html'
            return
          }
          let 重置结果 = await API管理器.请求postJson('/api/system/reset-database', {})
          if (重置结果.status === 'success') {
            await 显示对话框(
              '数据库重置成功！即将跳转到登录页。请在服务端控制台查看新生成的管理员密码（如果你没有配置固定默认密码的话）。',
            )
            window.location.href = './index.html'
          } else {
            await 显示对话框(`重置失败: ${重置结果.data}`)
          }
        },
      })

      let 警告文字 = 创建元素('div', {
        textContent:
          '警告：点击按钮将清空所有表数据并重新初始化数据库。如果您没有配置 DEFAULT_SYSTEM_PWD，请准备好查看控制台输出的新密码。',
        style: { fontSize: '13px', color: 'var(--次要文字颜色)', lineHeight: '1.6' },
      })

      内容容器.append(
        创建设置卡片({ 标题: '危险操作 · 系统重置', 强调: '危险', 内容: [警告文字, 创建底部操作栏([重置按钮], true)] }),
      )
    }

    this.shadow.replaceChildren(样式元素, 根容器)
    await this.加载数据(this.渲染信号)
  }

  private async 加载数据(信号: AbortSignal): Promise<void> {
    if (this.用户信息 !== undefined && this.用户信息.is_admin === true && this.系统配置表单 !== undefined) {
      let 系统配置 = await API管理器.请求postJson并处理错误('/api/system/get-system-config', {}, { 信号 })
      this.系统配置表单.设置初始数据(系统配置)
    }

    if (this.用户配置表单 !== undefined) {
      let 用户配置 = await API管理器.请求postJson并处理错误('/api/user/get-user-config', {}, { 信号 })
      this.用户配置表单.设置初始数据(用户配置)
    }
  }

  private async 保存系统配置(): Promise<void> {
    if (this.系统配置表单 === undefined) return
    let 数据 = this.系统配置表单.获得数据()
    await API管理器.请求postJson并处理错误('/api/system/update-system-config', 数据)
    成功提示('系统配置保存成功')
  }

  private async 保存用户配置(): Promise<void> {
    if (this.用户配置表单 === undefined) return
    let 数据 = this.用户配置表单.获得数据()
    await 主题管理器.设置主题(数据.theme)
    成功提示('主题配置保存成功')
  }
}
