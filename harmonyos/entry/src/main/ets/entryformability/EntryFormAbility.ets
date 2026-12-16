import { formBindingData, FormExtensionAbility, formInfo, formProvider } from '@kit.FormKit';
import { Want } from '@kit.AbilityKit';
import { ZhiXiApi } from '../common/ZhiXiApi';
import { AppConfig } from '../common/AppConfig';

export default class EntryFormAbility extends FormExtensionAbility {
  onAddForm(want: Want): formBindingData.FormBindingData {
    const formId = want.parameters?.[formInfo.FormParam.IDENTITY_KEY] as string | undefined;
    const initData: Record<string, Object> = {
      title: '知析今日复习助手',
      dueCount: 26,
      highlightTopic: '点击同步遗忘曲线待复习队列',
      statusLabel: 'HarmonyOS 元服务卡片'
    };
    if (formId) {
      this.refreshFormFromCloud(formId);
    }
    return formBindingData.createFormBindingData(initData);
  }

  onUpdateForm(formId: string): void {
    this.refreshFormFromCloud(formId);
  }

  onFormEvent(formId: string, _message: string): void {
    this.refreshFormFromCloud(formId);
  }

  private refreshFormFromCloud(formId: string): void {
    const sid = AppConfig.getSessionId();
    ZhiXiApi.getDueItems(sid)
      .then((items) => {
        const firstTopic = items.length > 0 ? items[0].name : '今日复习已清零，点击拓展新课';
        const binding = formBindingData.createFormBindingData({
          title: '知析今日复习助手',
          dueCount: items.length,
          highlightTopic: firstTopic,
          statusLabel: `华为云实时同步 · ${items.length} 项待复习`
        });
        formProvider.updateForm(formId, binding).catch(() => {});
      })
      .catch(() => {});
  }
}
