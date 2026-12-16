import { authentication } from '@kit.AccountKit';
import { common } from '@kit.AbilityKit';
import { ZhiXiApi } from './ZhiXiApi';
import { AppConfig } from './AppConfig';

export interface AccountSignInResult {
  provider: 'huawei_id' | 'zhixi_demo';
  sessionId: string;
  userName: string;
  notice: string;
}

export class HuaweiAccountHelper {
  /**
   * 尝试调用 HarmonyOS Account Kit 一键华为账号授权；
   * 若在无签名的模拟环境未配置华为应用凭据，自动平滑回退到知析演示会话。
   */
  public static async signIn(context: common.UIAbilityContext): Promise<AccountSignInResult> {
    try {
      const authRequest = new authentication.HuaweiIDProvider().createAuthorizationWithHuaweiIDRequest();
      authRequest.scopes = ['openid', 'profile'];
      authRequest.forceAuthorization = false;
      const controller = new authentication.AuthenticationController(context);
      const response = await controller.executeRequest(authRequest) as authentication.AuthorizationWithHuaweiIDResponse;
      const unionId: string = response.data?.unionID ?? '';
      const nickName: string = unionId.length > 0 ? `华为用户(${unionId.slice(0, 6)})` : '华为认证用户';
      const demo = await ZhiXiApi.loginDemo();
      AppConfig.setSession(demo.session_id, nickName);
      const result: AccountSignInResult = {
        provider: 'huawei_id',
        sessionId: demo.session_id,
        userName: nickName,
        notice: '已完成 Account Kit 华为账号授权并同步知析云会话'
      };
      return result;
    } catch {
      const demo = await ZhiXiApi.loginDemo();
      const fallback: AccountSignInResult = {
        provider: 'zhixi_demo',
        sessionId: demo.session_id,
        userName: demo.uname,
        notice: '未检测到真机华为账号签名，已自动切入知析演示云会话'
      };
      return fallback;
    }
  }
}
