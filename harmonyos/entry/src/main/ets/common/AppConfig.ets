export class AppConfig {
  // 华为云 ECS 公网默认地址（本地联调时可在「多端·我的」设置页切换为宿主机局域网 IP:8000 / :3000）
  public static readonly DEFAULT_API_BASE: string = 'http://47.93.38.7/api/proxy';
  public static readonly DEFAULT_WEB_BASE: string = 'http://47.93.38.7';

  public static getApiBase(): string {
    const val = AppStorage.get<string>('zhixi_api_base');
    const raw = val && val.trim().length > 0 ? val.trim() : AppConfig.DEFAULT_API_BASE;
    return raw.replace(/\/+$/, '');
  }

  public static setApiBase(url: string): void {
    AppStorage.setOrCreate<string>('zhixi_api_base', url.trim().replace(/\/+$/, ''));
  }

  public static getWebBase(): string {
    const val = AppStorage.get<string>('zhixi_web_base');
    const raw = val && val.trim().length > 0 ? val.trim() : AppConfig.DEFAULT_WEB_BASE;
    return raw.replace(/\/+$/, '');
  }

  public static setWebBase(url: string): void {
    AppStorage.setOrCreate<string>('zhixi_web_base', url.trim().replace(/\/+$/, ''));
  }

  public static getSessionId(): string {
    const val = AppStorage.get<string>('zhixi_session_id');
    return val && val.trim().length > 0 ? val.trim() : 'demo_session';
  }

  public static setSession(sessionId: string, userName: string): void {
    AppStorage.setOrCreate<string>('zhixi_session_id', sessionId);
    AppStorage.setOrCreate<string>('zhixi_user_name', userName);
  }

  public static getCeliaToken(): string {
    const val = AppStorage.get<string>('zhixi_celia_token');
    return val ? val.trim() : '';
  }

  public static setCeliaToken(token: string): void {
    AppStorage.setOrCreate<string>('zhixi_celia_token', token.trim());
  }
}
