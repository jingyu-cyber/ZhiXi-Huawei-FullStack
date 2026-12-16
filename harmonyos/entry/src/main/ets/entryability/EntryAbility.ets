import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.WindowKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { AppConfig } from '../common/AppConfig';

const DOMAIN = 0x0001;

export default class EntryAbility extends UIAbility {
  private handleWantRouting(want: Want): void {
    const params: Record<string, Object> | undefined = want.parameters;
    if (params) {
      const targetRoute = params['zhixiRoute'];
      if (typeof targetRoute === 'string' && targetRoute.length > 0) {
        AppStorage.setOrCreate<string>('zhixi_pending_route', targetRoute);
      }
      const restoredTab = params['zhixiTab'];
      if (typeof restoredTab === 'number') {
        AppStorage.setOrCreate<number>('zhixi_active_tab', restoredTab);
      }
      const restoredSession = params['zhixiSessionId'];
      if (typeof restoredSession === 'string' && restoredSession.length > 0) {
        AppStorage.setOrCreate<string>('zhixi_session_id', restoredSession);
      }
    }

    if (want.uri && want.uri.startsWith('zhixi://open')) {
      const rawPath = want.uri.replace('zhixi://open', '') || '/dashboard';
      const path = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
      AppStorage.setOrCreate<string>('zhixi_pending_route', path);
      if (path.startsWith('/plan')) {
        AppStorage.setOrCreate<number>('zhixi_active_tab', 1);
      } else if (
        path.startsWith('/graph') ||
        path.startsWith('/garden') ||
        path.startsWith('/qa') ||
        path.startsWith('/decision') ||
        path.startsWith('/harmony') ||
        path.startsWith('/studio') ||
        path.startsWith('/dashboard')
      ) {
        AppStorage.setOrCreate<number>('zhixi_active_tab', 2);
      }
    }
  }

  onCreate(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    hilog.info(DOMAIN, 'ZhiXi', 'EntryAbility onCreate');
    this.handleWantRouting(want);
  }

  onNewWant(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    hilog.info(DOMAIN, 'ZhiXi', 'EntryAbility onNewWant');
    this.handleWantRouting(want);
  }

  // HarmonyOS 分布式迁移（Continuation）：在发起流转时打包当前学习 Tab 与会话状态
  onContinue(wantParam: Record<string, Object>): AbilityConstant.OnContinueResult {
    const activeTab = AppStorage.get<number>('zhixi_active_tab') ?? 0;
    const webRoute = AppStorage.get<string>('zhixi_pending_route') ?? '/graph';
    wantParam['zhixiTab'] = activeTab;
    wantParam['zhixiRoute'] = webRoute;
    wantParam['zhixiSessionId'] = AppConfig.getSessionId();
    hilog.info(DOMAIN, 'ZhiXi', 'EntryAbility onContinue packed tab=%{public}d', activeTab);
    return AbilityConstant.OnContinueResult.AGREE;
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/Index', (err) => {
      if (err.code) {
        hilog.error(DOMAIN, 'ZhiXi', 'Failed to load Index: %{public}s', JSON.stringify(err));
      }
    });
  }
}
