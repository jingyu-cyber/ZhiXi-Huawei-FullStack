import { webview } from '@kit.ArkWeb';
import { LengthMetrics } from '@kit.ArkUI';
import { common } from '@kit.AbilityKit';
import { AppConfig } from '../common/AppConfig';
import { CeliaA2AResponse, ContinuationRecord, DueItem, SystemCapabilities, TreeStats, ZhiXiApi } from '../common/ZhiXiApi';
import { HuaweiAccountHelper } from '../common/HuaweiAccountHelper';

class HarmonyJsBridgeImpl {
  private getSessionFn: () => string;
  private routeChangeFn: (route: string) => void;

  constructor(getSessionFn: () => string, routeChangeFn: (route: string) => void) {
    this.getSessionFn = getSessionFn;
    this.routeChangeFn = routeChangeFn;
  }

  getSessionId(): string {
    return this.getSessionFn();
  }

  notifyRouteChange(route: string): void {
    this.routeChangeFn(route);
  }
}

@Entry
@Component
struct Index {
  @StorageLink('zhixi_active_tab') currentTab: number = 0;
  @StorageLink('zhixi_pending_route') pendingWebRoute: string = '/graph';
  @StorageLink('zhixi_session_id') sessionId: string = 'demo_session';
  @StorageLink('zhixi_user_name') userName: string = '演示用户';

  @State apiBaseInput: string = AppConfig.getApiBase();
  @State webBaseInput: string = AppConfig.getWebBase();
  @State caps: SystemCapabilities | null = null;
  @State stats: TreeStats | null = null;
  @State dueItems: DueItem[] = [];
  @State dueIdx: number = 0;
  @State celiaPrompt: string = '今天有哪些到期复习内容，帮我安排 15 分钟计划';
  @State celiaLoading: boolean = false;
  @State celiaReply: CeliaA2AResponse | null = null;
  @State latestContinuation: ContinuationRecord | null = null;
  @State statusToast: string = '';

  private webController: webview.WebviewController = new webview.WebviewController();
  private jsBridge: HarmonyJsBridgeImpl = new HarmonyJsBridgeImpl(
    (): string => this.sessionId,
    (route: string): void => {
      this.pendingWebRoute = route;
    }
  );

  aboutToAppear(): void {
    void this.refreshCloudData();
  }

  private async refreshCloudData(): Promise<void> {
    const [c, s, d, cont] = await Promise.all([
      ZhiXiApi.getCapabilities().catch(() => null),
      ZhiXiApi.getTreeStats(this.sessionId).catch(() => null),
      ZhiXiApi.getDueItems(this.sessionId).catch(() => [] as DueItem[]),
      ZhiXiApi.getContinuation(this.sessionId).catch(() => null)
    ]);
    if (c) this.caps = c;
    if (s) this.stats = s;
    this.dueItems = d;
    if (cont) {
      this.latestContinuation = cont;
      if (cont.route && cont.route.length > 0) {
        this.pendingWebRoute = cont.route;
      }
    }
    if (!c && !s && d.length === 0 && !cont) {
      this.statusToast = '无法连接后端服务，请在「我的」中配置华为云或局域网服务地址';
    }
  }

  private async askCelia(): Promise<void> {
    if (!this.celiaPrompt.trim() || this.celiaLoading) return;
    this.celiaLoading = true;
    try {
      this.celiaReply = await ZhiXiApi.invokeCeliaA2A(this.celiaPrompt.trim(), this.sessionId, 'phone');
    } catch {
      this.statusToast = '小艺 A2A 请求失败，请确认后端地址可用';
    } finally {
      this.celiaLoading = false;
    }
  }

  private async rateDueItem(quality: number): Promise<void> {
    if (this.dueItems.length === 0) return;
    const cur = this.dueItems[this.dueIdx % this.dueItems.length];
    try {
      await ZhiXiApi.submitReview(this.sessionId, cur.node_id, quality);
      this.dueItems = this.dueItems.filter((it) => it.node_id !== cur.node_id);
      this.dueIdx = 0;
      this.statusToast = `已完成「${cur.name}」复习打卡`;
    } catch {
      this.statusToast = '复习提交失败，请检查网络连接';
    }
  }

  private async handoffToDevice(targetDevice: string, route: string): Promise<void> {
    try {
      const payload: ContinuationRecord = {
        session_id: this.sessionId,
        source_device: 'harmony_phone',
        target_device: targetDevice,
        route,
        active_topic: this.dueItems[0]?.name ?? '知识图谱总览',
        due_count: this.dueItems.length,
        summary: `从鸿蒙原生端发起流转至 ${targetDevice}`
      };
      await ZhiXiApi.saveContinuation(payload);
      this.statusToast = `已写入华为云流转状态（目标：${targetDevice} -> ${route}）`;
    } catch {
      this.statusToast = '流转状态保存失败';
    }
  }

  @Builder
  buildOverviewTab() {
    Scroll() {
      Column({ space: 14 }) {
        Column({ space: 6 }) {
          Text('知析 ZhiXi · HarmonyOS NEXT')
            .fontSize(20)
            .fontWeight(FontWeight.Bold)
            .fontColor('#1C2621')
          Text(`当前用户：${this.userName} · 华为云模型：${this.caps?.huawei_maas_model ?? 'ModelArts MaaS'}`)
            .fontSize(13)
            .fontColor('#55635B')
        }
        .width('100%')
        .padding(16)
        .backgroundColor('#FFFFFF')
        .borderRadius(16)

        // 核心学习指标
        Row({ space: 10 }) {
          Column({ space: 4 }) {
            Text(`${this.stats?.total_nodes ?? 0}`).fontSize(22).fontWeight(FontWeight.Bold).fontColor('#2E6B4F')
            Text('知识节点').fontSize(12).fontColor('#55635B')
          }
          .layoutWeight(1).padding(14).backgroundColor('#FFFFFF').borderRadius(14)

          Column({ space: 4 }) {
            Text(`${this.stats?.total_videos ?? 0}`).fontSize(22).fontWeight(FontWeight.Bold).fontColor('#2563EB')
            Text('编译课程').fontSize(12).fontColor('#55635B')
          }
          .layoutWeight(1).padding(14).backgroundColor('#FFFFFF').borderRadius(14)

          Column({ space: 4 }) {
            Text(`${this.dueItems.length}`).fontSize(22).fontWeight(FontWeight.Bold).fontColor('#D97706')
            Text('待复习').fontSize(12).fontColor('#55635B')
          }
          .layoutWeight(1).padding(14).backgroundColor('#FFFFFF').borderRadius(14)
        }
        .width('100%')

        // 华为云底座能力状态
        if (this.latestContinuation) {
          Column({ space: 8 }) {
            Text('🔗 云端跨端接续（Continuation）')
              .fontSize(14).fontWeight(FontWeight.Bold).fontColor('#1C2621').width('100%')
            Text(`${this.latestContinuation.active_topic ?? '最近学习任务'} · 路由 ${this.latestContinuation.route} · 待复习 ${this.latestContinuation.due_count} 项`)
              .fontSize(12.5).fontColor('#55635B').width('100%')
            Button('继续当前跨端学习')
              .width('100%')
              .backgroundColor('#2563EB')
              .onClick(() => {
                this.navigateWebRoute(this.latestContinuation?.route ?? '/graph');
              })
          }
          .width('100%').padding(14).backgroundColor('#FFFFFF').borderRadius(16)
        }

        if (this.caps) {
          Column({ space: 8 }) {
            Text('☁️ 华为云底座实时状态')
              .fontSize(14).fontWeight(FontWeight.Bold).fontColor('#1C2621').width('100%')
            Flex({ wrap: FlexWrap.Wrap, space: { main: LengthMetrics.vp(6), cross: LengthMetrics.vp(6) } }) {
              Text(`${this.caps.llm_ready ? '✓' : '○'} LLM(${this.caps.llm_provider})`).fontSize(11).padding(6).backgroundColor('#EFECE4').borderRadius(8)
              Text(`${this.caps.rds_ready ? '✓' : '○'} RDS/GaussDB`).fontSize(11).padding(6).backgroundColor('#EFECE4').borderRadius(8)
              Text(`${this.caps.obs_ready ? '✓' : '○'} OBS 存储`).fontSize(11).padding(6).backgroundColor('#EFECE4').borderRadius(8)
              Text(`${this.caps.sis_ready ? '✓' : '○'} SIS 语音`).fontSize(11).padding(6).backgroundColor('#EFECE4').borderRadius(8)
              Text(`${this.caps.ocr_ready ? '✓' : '○'} OCR 视觉`).fontSize(11).padding(6).backgroundColor('#EFECE4').borderRadius(8)
              Text(`${this.caps.celia_a2a_ready ? '✓' : '○'} 小艺 A2A`).fontSize(11).padding(6).backgroundColor('#EFECE4').borderRadius(8)
            }
          }
          .width('100%').padding(14).backgroundColor('#FFFFFF').borderRadius(16)
        }

        // 小艺 A2A 直连伴学
        Column({ space: 10 }) {
          Text('✨ 小艺 A2A 智能调度')
            .fontSize(15).fontWeight(FontWeight.Bold).fontColor('#1C2621').width('100%')
          TextInput({ text: this.celiaPrompt, placeholder: '向小艺·小析发出学习指令...' })
            .onChange((val: string) => { this.celiaPrompt = val; })
            .backgroundColor('#F6F3EB')
            .borderRadius(10)
          Button(this.celiaLoading ? '小艺调度中...' : '调用小艺 A2A 生成方案')
            .width('100%')
            .backgroundColor('#2E6B4F')
            .onClick(() => { void this.askCelia(); })

          if (this.celiaReply) {
            Column({ space: 6 }) {
              Text(`[${this.celiaReply.skill}] ${this.celiaReply.card.title}`)
                .fontSize(12).fontWeight(FontWeight.Bold).fontColor('#2E6B4F')
              Text(this.celiaReply.answer).fontSize(13).fontColor('#1C2621').lineHeight(20)
            }
            .width('100%').padding(12).backgroundColor('#F6F3EB').borderRadius(12)
          }
        }
        .width('100%').padding(16).backgroundColor('#FFFFFF').borderRadius(16)
      }
      .padding(16)
    }
    .backgroundColor('#F6F3EB')
    .height('100%')
  }

  @Builder
  buildReviewTab() {
    Column({ space: 14 }) {
      Text(`今日遗忘曲线队列（剩余 ${this.dueItems.length} 项）`)
        .fontSize(18).fontWeight(FontWeight.Bold).fontColor('#1C2621').width('100%')

      if (this.dueItems.length === 0) {
        Column({ space: 10 }) {
          Text('🎉 今日到期知识点已全部巩固完成').fontSize(16).fontColor('#2E6B4F').fontWeight(FontWeight.Bold)
          Button('刷新云端队列').backgroundColor('#2E6B4F').onClick(() => { void this.refreshCloudData(); })
        }
        .width('100%').padding(28).backgroundColor('#FFFFFF').borderRadius(16)
      } else {
        Column({ space: 12 }) {
          Text(this.dueItems[this.dueIdx % this.dueItems.length].name)
            .fontSize(22).fontWeight(FontWeight.Bold).fontColor('#1C2621').width('100%')
          Text(this.dueItems[this.dueIdx % this.dueItems.length].definition ?? '结合视频证据卡片回忆核心原理与推导过程')
            .fontSize(14).fontColor('#55635B').lineHeight(22).width('100%')

          Row({ space: 8 }) {
            Button('还需复习').layoutWeight(1).backgroundColor('#DC2626').onClick(() => { void this.rateDueItem(2); })
            Button('基本掌握').layoutWeight(1).backgroundColor('#D97706').onClick(() => { void this.rateDueItem(4); })
            Button('已经掌握').layoutWeight(1).backgroundColor('#2E6B4F').onClick(() => { void this.rateDueItem(5); })
          }
          .width('100%').margin({ top: 10 })
        }
        .width('100%').padding(20).backgroundColor('#FFFFFF').borderRadius(18)
      }
    }
    .padding(16)
    .width('100%')
    .height('100%')
    .backgroundColor('#F6F3EB')
  }

  private navigateWebRoute(route: string): void {
    const cleanRoute = route.startsWith('/') ? route : `/${route}`;
    this.pendingWebRoute = cleanRoute;
    this.currentTab = 2;
    try {
      this.webController.loadUrl(`${AppConfig.getWebBase()}${cleanRoute}`);
    } catch {
      // Web 组件尚未首次挂载时由 Web({ src }) 自动加载 pendingWebRoute
    }
  }

  @Builder
  buildWebSpaceTab() {
    Column() {
      Row({ space: 8 }) {
        Button('3D 图谱').height(30).fontSize(12).backgroundColor('#2E6B4F')
          .onClick(() => {
            this.navigateWebRoute('/graph');
          })
        Button('3D 花园').height(30).fontSize(12).backgroundColor('#059669')
          .onClick(() => {
            this.navigateWebRoute('/garden');
          })
        Button('智创工坊').height(30).fontSize(12).backgroundColor('#2563EB')
          .onClick(() => {
            this.navigateWebRoute('/studio');
          })
      }
      .width('100%').padding(8).backgroundColor('#EFECE4')

      Web({
        src: `${AppConfig.getWebBase()}${this.pendingWebRoute}`,
        controller: this.webController
      })
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .javaScriptProxy({
          object: this.jsBridge,
          name: 'zhixiHarmonyBridge',
          methodList: ['getSessionId', 'notifyRouteChange'],
          controller: this.webController
        })
        .layoutWeight(1)
        .width('100%')
    }
    .width('100%').height('100%')
  }

  @Builder
  buildProfileFlowTab() {
    Scroll() {
      Column({ space: 14 }) {
        Column({ space: 10 }) {
          Text('华为账号 Account Kit & 云会话').fontSize(16).fontWeight(FontWeight.Bold).width('100%')
          Text(`当前账号：${this.userName} (${this.sessionId})`).fontSize(13).fontColor('#55635B').width('100%')
          Button('华为账号一键登录 / 同步演示会话')
            .width('100%')
            .backgroundColor('#C8102E')
            .onClick(async () => {
              const ctx = this.getUIContext().getHostContext() as common.UIAbilityContext;
              const res = await HuaweiAccountHelper.signIn(ctx);
              this.sessionId = res.sessionId;
              this.userName = res.userName;
              this.statusToast = res.notice;
              void this.refreshCloudData();
            })
        }
        .padding(16).backgroundColor('#FFFFFF').borderRadius(16).width('100%')

        Column({ space: 10 }) {
          Text('鸿蒙分布式跨端流转（Continuation）').fontSize(16).fontWeight(FontWeight.Bold).width('100%')
          Row({ space: 8 }) {
            Button('流转至平板精读').layoutWeight(1).backgroundColor('#2563EB')
              .onClick(() => { void this.handoffToDevice('tablet', '/graph'); })
            Button('推送至手表闪卡').layoutWeight(1).backgroundColor('#7C3AED')
              .onClick(() => { void this.handoffToDevice('watch', '/plan'); })
          }.width('100%')
          Button('投屏至智慧屏 3D 花园').width('100%').backgroundColor('#0F766E')
            .onClick(() => { void this.handoffToDevice('screen', '/garden'); })
        }
        .padding(16).backgroundColor('#FFFFFF').borderRadius(16).width('100%')

        Column({ space: 8 }) {
          Text('华为云服务地址配置').fontSize(15).fontWeight(FontWeight.Bold).width('100%')
          TextInput({ text: this.apiBaseInput, placeholder: '后端 API 地址 (如 http://ecs-ip:8000)' })
            .onChange((v: string) => { this.apiBaseInput = v; }).backgroundColor('#F6F3EB')
          TextInput({ text: this.webBaseInput, placeholder: 'Web 星图地址 (如 http://ecs-ip:3000)' })
            .onChange((v: string) => { this.webBaseInput = v; }).backgroundColor('#F6F3EB')
          Button('保存并刷新连接')
            .width('100%')
            .backgroundColor('#2E6B4F')
            .onClick(() => {
              AppConfig.setApiBase(this.apiBaseInput);
              AppConfig.setWebBase(this.webBaseInput);
              this.statusToast = '云端服务地址已更新';
              void this.refreshCloudData();
            })
        }
        .padding(16).backgroundColor('#FFFFFF').borderRadius(16).width('100%')
      }
      .padding(16)
    }
    .backgroundColor('#F6F3EB')
    .height('100%')
  }

  build() {
    Column() {
      if (this.statusToast.length > 0) {
        Text(this.statusToast)
          .fontSize(12)
          .fontColor('#FFFFFF')
          .backgroundColor('#2E6B4F')
          .width('100%')
          .padding({ left: 12, right: 12, top: 6, bottom: 6 })
          .onClick(() => { this.statusToast = ''; })
      }

      Tabs({ barPosition: BarPosition.End, index: this.currentTab }) {
        TabContent() { this.buildOverviewTab() }.tabBar('总览·小艺')
        TabContent() { this.buildReviewTab() }.tabBar('今日复习')
        TabContent() { this.buildWebSpaceTab() }.tabBar('3D 星图')
        TabContent() { this.buildProfileFlowTab() }.tabBar('多端·我的')
      }
      .onChange((index: number) => {
        this.currentTab = index;
        if (index === 2) {
          this.navigateWebRoute(this.pendingWebRoute);
        }
      })
      .layoutWeight(1)
    }
    .width('100%')
    .height('100%')
  }
}
