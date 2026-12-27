import type { Messages } from "../../index";

/**
 * Messages for the "auth" area.
 *
 * Flat, dotted keys. A key whose text differs by count is written as
 * "singular|plural" and rendered with `t(key, { count })`, which selects
 * the form with Intl.PluralRules for the active locale.
 */
export const auth = {
  "auth.preparing": "正在准备…",
  "auth.error.connection": "请检查网络连接后重试。",
  "auth.error.wait": "尝试次数过多，请稍等一分钟后重试。",
  "auth.error.registrationUnknown": "暂时无法确认是否注册成功。请先尝试登录，再决定是否重新使用邀请码。",
  "auth.error.resetUnknown": "暂时无法确认密码是否已更改。请先尝试用新密码登录，再决定是否重新获取链接。",
  "auth.field.invitation": "邀请码",
  "auth.signUp.invited": "请使用邀请中的一次性邀请码和受邀邮箱注册。",
  "auth.error.invitation": "请检查邀请码和受邀邮箱。若邀请码已过期或已使用，请索取新的邀请码。",
  "auth.field.email": "邮箱",
  "auth.field.password": "密码",
  "auth.field.newPassword": "新密码",
  "auth.field.confirmPassword": "确认密码",

  "auth.password.rule": "至少 8 个字符。",

  "auth.error.emailRequired": "请输入邮箱。",
  "auth.error.invalidCredentials": "邮箱或密码错误。",
  "auth.error.invalidEmail": "请输入有效的邮箱地址。",
  "auth.error.emailNotVerified": "该邮箱地址尚未验证。",
  "auth.error.userExists": "该邮箱已注册账户。",
  "auth.error.passwordTooShort": "密码至少需要 8 个字符。",
  "auth.error.passwordMismatch": "两次输入的密码不一致。",
  "auth.error.invalidToken": "该链接无效。",
  "auth.error.tokenExpired": "该链接已过期。",
  "auth.error.signUpFailed": "无法创建账户。",
  "auth.error.resetLinkFailed": "无法发送重置链接，请重试。",
  "auth.error.resetFailed": "无法重置密码，请重新获取链接。",
  "auth.error.offlinePreparationFailed": "无法安全地准备离线训练数据，请重试。",
  "auth.error.offlineAfterSignUp": "账户已创建，但无法准备离线训练数据，请重新登录。",
  "auth.error.offlineClearFailed": "无法清除离线训练数据，已停止退出登录。",
  "auth.error.socialFailed": "登录已取消或未能完成，请选择一种登录方式重试。",
  "auth.error.completionSignOutFailed": "无法安全地完成登录或退出登录，请先重试退出登录。",

  "auth.social.methods": "第三方登录方式",
  "auth.social.continue": "使用 {provider} 继续",
  "auth.social.redirecting": "正在打开 {provider}…",
  "auth.social.orEmail": "或使用邮箱",
  "auth.native.body": "请在此安全浏览器中继续。登录成功后将返回 Forte，不会通过链接传递你的会话。",
  "auth.complete.title": "正在完成登录",
  "auth.complete.preparing": "正在安全地准备你的离线训练数据…",
  "auth.complete.retrySignOut": "重试退出登录",
  "auth.complete.back": "返回登录",

  "auth.signIn.missingFields": "请输入邮箱和密码。",
  "auth.signIn.submitting": "登录中…",
  "auth.signIn.offline": "离线使用",
  "auth.signIn.noAccount": "已收到邀请？",

  "auth.signUp.title": "创建账户",
  "auth.signUp.submitting": "正在创建账户…",
  "auth.signUp.haveAccount": "已有账户？",

  "auth.forgotPassword.title": "重置密码",
  "auth.forgotPassword.submit": "发送重置链接",
  "auth.forgotPassword.sending": "发送中…",
  "auth.forgotPassword.sent": "如果该邮箱对应的账户存在，重置链接正在发送中。",
  "auth.forgotPassword.remembered": "想起来了？",

  "auth.resetPassword.title": "设置新密码",
  "auth.resetPassword.submit": "修改密码",
  "auth.resetPassword.doneTitle": "密码已修改",
  "auth.resetPassword.doneText": "你的密码已修改完成。",
  "auth.resetPassword.invalidTitle": "重置链接无效",
  "auth.resetPassword.invalidText": "该重置链接缺失或已过期。",
  "auth.resetPassword.requestNew": "重新获取链接",

  "auth.verifyEmail.failedTitle": "验证失败",
  "auth.verifyEmail.failedText": "无法验证你的邮箱地址，链接可能已过期或已被使用。",
  "auth.verifyEmail.resend": "重新发送验证邮件",
  "auth.verifyEmail.verifiedTitle": "邮箱已验证",
  "auth.verifyEmail.verifiedText": "你的邮箱地址验证完成。",
} as const satisfies Partial<Messages>;
