import {
  AbilityConstant, Configuration, ConfigurationConstant, EnvironmentCallback, UIAbility, Want
} from '@kit.AbilityKit';
import { hilog } from '@kit.PerformanceAnalysisKit';
import { window } from '@kit.ArkUI';
import { WebStudioService } from '../service/WebStudioService';

const DOMAIN = 0x0000;

/** 应用级环境回调：补充 UIAbility.onConfigurationUpdate，统一处理系统深浅色变化。 */
class StudioEnvironmentCallback extends EnvironmentCallback {
  onConfigurationUpdated(config: Configuration): void {
    if (config.colorMode !== undefined) {
      WebStudioService.getInstance().setSystemColorMode(config.colorMode);
    }
  }

  onMemoryLevel(level: AbilityConstant.MemoryLevel): void {
    // 不处理内存等级通知。
  }
}

export default class EntryAbility extends UIAbility {
  onCreate(want: Want, launchParam: AbilityConstant.LaunchParam): void {
    this.context.getApplicationContext().setColorMode(ConfigurationConstant.ColorMode.COLOR_MODE_NOT_SET);
    try {
      this.context.getApplicationContext().on('environment', new StudioEnvironmentCallback());
    } catch (e) {
      hilog.warn(DOMAIN, 'testTag', 'register environment callback failed: %{public}s', JSON.stringify(e));
    }
    hilog.info(DOMAIN, 'testTag', '%{public}s', 'Ability onCreate');
  }

  onDestroy(): void {
    hilog.info(DOMAIN, 'testTag', '%{public}s', 'Ability onDestroy');
  }

  onConfigurationUpdate(newConfig: Configuration): void {
    hilog.info(DOMAIN, 'testTag', 'Ability onConfigurationUpdate colorMode=%{public}s',
      String(newConfig.colorMode));
    if (newConfig.colorMode !== undefined) {
      WebStudioService.getInstance().setSystemColorMode(newConfig.colorMode);
    }
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    // Main window is created, set main page for this ability
    hilog.info(DOMAIN, 'testTag', '%{public}s', 'Ability onWindowStageCreate');

    windowStage.loadContent('pages/Index', (err) => {
      if (err.code) {
        hilog.error(DOMAIN, 'testTag', 'Failed to load the content. Cause: %{public}s', JSON.stringify(err));
        return;
      }
      hilog.info(DOMAIN, 'testTag', 'Succeeded in loading the content.');
    });
  }

  onWindowStageDestroy(): void {
    // Main window is destroyed, release UI related resources
    hilog.info(DOMAIN, 'testTag', '%{public}s', 'Ability onWindowStageDestroy');
  }

  onForeground(): void {
    // Ability has brought to foreground
    hilog.info(DOMAIN, 'testTag', '%{public}s', 'Ability onForeground');
  }

  onBackground(): void {
    // Ability has back to background
    hilog.info(DOMAIN, 'testTag', '%{public}s', 'Ability onBackground');
  }
}
