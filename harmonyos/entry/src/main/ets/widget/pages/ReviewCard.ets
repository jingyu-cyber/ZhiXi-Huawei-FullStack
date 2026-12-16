const localStorage = new LocalStorage();

@Entry(localStorage)
@Component
struct ReviewCard {
  @LocalStorageProp('title') title: string = '知析今日复习助手';
  @LocalStorageProp('dueCount') dueCount: number = 26;
  @LocalStorageProp('highlightTopic') highlightTopic: string = '点击直达今日待复习闪卡';
  @LocalStorageProp('statusLabel') statusLabel: string = 'HarmonyOS 元服务卡片';

  build() {
    Column({ space: 8 }) {
      Row() {
        Text('知析 ZhiXi')
          .fontSize(12)
          .fontWeight(FontWeight.Bold)
          .fontColor('#2E6B4F')
        Blank()
        Text(`${this.dueCount} 待复习`)
          .fontSize(11)
          .fontWeight(FontWeight.Bold)
          .fontColor('#FFFFFF')
          .backgroundColor('#2E6B4F')
          .borderRadius(10)
          .padding({ left: 8, right: 8, top: 3, bottom: 3 })
      }
      .width('100%')

      Text(this.highlightTopic)
        .fontSize(15)
        .fontWeight(FontWeight.Medium)
        .fontColor('#1C2621')
        .maxLines(2)
        .textOverflow({ overflow: TextOverflow.Ellipsis })
        .width('100%')

      Blank()

      Row({ space: 8 }) {
        Button('开始复习')
          .fontSize(12)
          .height(28)
          .backgroundColor('#2E6B4F')
          .fontColor('#FFFFFF')
          .borderRadius(14)
          .onClick(() => {
            postCardAction(this, {
              action: 'router',
              abilityName: 'EntryAbility',
              params: { zhixiTab: 1, zhixiRoute: '/plan' }
            });
          })

        Button('问小析')
          .fontSize(12)
          .height(28)
          .backgroundColor('#ECE7DB')
          .fontColor('#1C2621')
          .borderRadius(14)
          .onClick(() => {
            postCardAction(this, {
              action: 'router',
              abilityName: 'EntryAbility',
              params: { zhixiTab: 0, zhixiRoute: '/buddy' }
            });
          })
      }
      .width('100%')
    }
    .width('100%')
    .height('100%')
    .padding(14)
    .backgroundColor('#F6F3EB')
    .borderRadius(16)
  }
}
