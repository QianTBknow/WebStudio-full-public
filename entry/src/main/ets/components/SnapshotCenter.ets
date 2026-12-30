import { WebStudioService } from '../service/WebStudioService';
import {
  SnapshotSummary, SnapshotDiffResult, SnapshotDiffFile, SnapshotDiffLine, RestoreSummary
} from '../service/SnapshotCore';

function emptyDiff(): SnapshotDiffResult {
  const d: SnapshotDiffResult = {
    snapshotId: '', createdAt: 0, note: '', unchanged: 0, addedCount: 0, removedCount: 0,
    modifiedCount: 0, skipped: 0, addedLines: 0, removedLines: 0, files: []
  };
  return d;
}

/**
 * 原生项目版本快照面板（纯 ArkTS / ArkUI）。
 * 展示沙箱内保存的文本项目快照，支持一键对比当前项目（原生行级 diff）与恢复。
 */
@Component
export struct SnapshotCenter {
  darkMode: boolean = true;
  projectId: string = '';
  projectName: string = '';
  onClose: () => void = () => {};
  onRestored: (summary: RestoreSummary) => void = () => {};
  @State snapshots: SnapshotSummary[] = [];
  @State note: string = '';
  @State message: string = '';
  @State messageIsError: boolean = false;
  @State busy: boolean = false;
  @State showDiff: boolean = false;
  @State diff: SnapshotDiffResult = emptyDiff();
  @State pendingAction: string = '';
  @State pendingId: string = '';

  private service: WebStudioService = WebStudioService.getInstance();

  aboutToAppear(): void {
    this.reload();
  }

  private reload(): void {
    try {
      this.snapshots = this.service.listSnapshots(this.projectId);
    } catch (e) {
      const err = e as Error;
      this.snapshots = [];
      this.message = '读取快照失败：' + (err && err.message ? err.message : '请稍后重试');
      this.messageIsError = true;
    }
  }

  private panelBg(): string {
    return this.darkMode ? '#0B1120' : '#F5F7FB';
  }

  private cardBg(): string {
    return this.darkMode ? '#141F32' : '#FFFFFF';
  }

  private insetBg(): string {
    return this.darkMode ? '#0F192A' : '#F1F5F9';
  }

  private textMain(): string {
    return this.darkMode ? '#F1F5F9' : '#111827';
  }

  private textSub(): string {
    return this.darkMode ? '#94A3B8' : '#64748B';
  }

  private lineColor(): string {
    return this.darkMode ? '#26354C' : '#E2E8F0';
  }

  private pad(n: number): string {
    return n < 10 ? '0' + n.toString() : n.toString();
  }

  private formatTime(ts: number): string {
    const d = new Date(ts);
    return d.getFullYear().toString() + '-' + this.pad(d.getMonth() + 1) + '-' + this.pad(d.getDate()) +
      ' ' + this.pad(d.getHours()) + ':' + this.pad(d.getMinutes()) + ':' + this.pad(d.getSeconds());
  }

  private formatClock(ts: number): string {
    const d = new Date(ts);
    return this.pad(d.getHours()) + ':' + this.pad(d.getMinutes());
  }

  private formatBytes(n: number): string {
    if (n >= 1024 * 1024) {
      return (Math.round(n / 1024 / 102.4) / 10).toString() + ' MB';
    }
    if (n >= 1024) {
      return (Math.round(n / 102.4) / 10).toString() + ' KB';
    }
    return n.toString() + ' B';
  }

  private backupHint(): string {
    if (this.snapshots.length === 0) {
      return '还没有快照。建议在开始大改或升级前，先建立一个可回滚的版本。';
    }
    const latest = this.snapshots[0];
    const days = Math.floor((Date.now() - latest.createdAt) / 86400000);
    if (days >= 3) {
      return '最近一次快照在 ' + days.toString() + ' 天前，建议为当前版本再建一个快照。';
    }
    return '最近备份：' + this.formatTime(latest.createdAt) + ' · 共 ' + this.snapshots.length.toString() + ' 个版本';
  }

  private hintColor(): string {
    if (this.snapshots.length === 0) {
      return '#FCD34D';
    }
    const days = Math.floor((Date.now() - this.snapshots[0].createdAt) / 86400000);
    return days >= 3 ? '#FCD34D' : '#6EE7B7';
  }

  private createSnapshot(): void {
    if (this.busy || this.projectId.length === 0) {
      return;
    }
    this.busy = true;
    this.message = '';
    try {
      const summary = this.service.createSnapshot(this.projectId, this.projectName, this.note);
      this.note = '';
      this.message = '已建立快照 · ' + this.formatTime(summary.createdAt) +
        ' · ' + summary.fileCount.toString() + ' 个文本文件';
      this.messageIsError = false;
      this.reload();
    } catch (e) {
      const err = e as Error;
      this.message = '建立快照失败：' + (err && err.message ? err.message : '请稍后重试');
      this.messageIsError = true;
    }
    this.busy = false;
  }

  private openDiff(snapshotId: string): void {
    try {
      this.diff = this.service.diffSnapshot(this.projectId, snapshotId);
      this.showDiff = true;
      this.message = '';
    } catch (e) {
      const err = e as Error;
      this.message = '对比失败：' + (err && err.message ? err.message : '请稍后重试');
      this.messageIsError = true;
    }
  }

  private askAction(action: string, snapshotId: string): void {
    this.pendingAction = action;
    this.pendingId = snapshotId;
  }

  private confirmPending(): void {
    if (this.busy) {
      return;
    }
    const action = this.pendingAction;
    const id = this.pendingId;
    this.pendingAction = '';
    this.pendingId = '';
    this.busy = true;
    if (action === 'restore') {
      try {
        const summary = this.service.restoreProjectSnapshot(this.projectId, id);
        this.message = '已恢复：写回 ' + summary.restoredFiles.toString() + ' 个文件' +
          (summary.removedFiles > 0 ? '，移除 ' + summary.removedFiles.toString() + ' 个当时不存在的文本文件' : '') +
          (summary.skipped > 0 ? '；跳过 ' + summary.skipped.toString() + ' 个二进制/超大文件' : '');
        this.messageIsError = false;
        this.showDiff = false;
        this.reload();
        this.onRestored(summary);
      } catch (e) {
        const err = e as Error;
        this.message = '恢复失败：' + (err && err.message ? err.message : '请稍后重试');
        this.messageIsError = true;
      }
    } else if (action === 'delete') {
      try {
        this.service.deleteSnapshot(this.projectId, id);
        this.message = '已删除该快照';
        this.messageIsError = false;
        if (this.diff.snapshotId === id) {
          this.showDiff = false;
        }
        this.reload();
      } catch (e) {
        const err = e as Error;
        this.message = '删除失败：' + (err && err.message ? err.message : '请稍后重试');
        this.messageIsError = true;
      }
    }
    this.busy = false;
  }

  private cancelPending(): void {
    this.pendingAction = '';
    this.pendingId = '';
  }

  private changeLabel(change: string): string {
    if (change === 'added') {
      return '新增';
    }
    if (change === 'removed') {
      return '删除';
    }
    return '修改';
  }

  private changeColor(change: string): string {
    if (change === 'added') {
      return '#34D399';
    }
    if (change === 'removed') {
      return '#F87171';
    }
    return '#FBBF24';
  }

  private diffLineColor(kind: string): string {
    if (kind === '+') {
      return '#6EE7B7';
    }
    if (kind === '-') {
      return '#FCA5A5';
    }
    return this.textSub();
  }

  private lineBg(kind: string): string {
    if (kind === '+') {
      return this.darkMode ? '#102B24' : '#ECFDF5';
    }
    if (kind === '-') {
      return this.darkMode ? '#2D1820' : '#FEF2F2';
    }
    return '#00000000';
  }

  @Builder
  snapshotCard(item: SnapshotSummary) {
    Column({ space: 10 }) {
      Row({ space: 10 }) {
        Column({ space: 2 }) {
          Text(item.note.length > 0 ? item.note : '手动快照')
            .fontSize(16)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.textMain())
            .maxLines(2)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .width('100%')
          Text(this.formatTime(item.createdAt))
            .fontSize(12)
            .fontColor(this.textSub())
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)
        Text(this.formatBytes(item.totalBytes))
          .fontSize(11)
          .fontColor(this.textSub())
          .padding({ left: 9, right: 9, top: 4, bottom: 4 })
          .backgroundColor(this.insetBg())
          .borderRadius(999)
      }
      .width('100%')
      .alignItems(VerticalAlign.Top)

      Text(item.fileCount.toString() + ' 个文本文件' +
        (item.skipped > 0 ? ' · 未纳入 ' + item.skipped.toString() + ' 个二进制/超大/忽略文件' : ''))
        .fontSize(12)
        .fontColor(this.textSub())
        .width('100%')

      Row({ space: 8 }) {
        Button('对比当前')
          .height(38)
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor('#FFFFFF')
          .backgroundColor('#2563EB')
          .borderRadius(11)
          .layoutWeight(1)
          .onClick(() => this.openDiff(item.id))
        Button('恢复此版本')
          .height(38)
          .fontSize(13)
          .fontWeight(FontWeight.Medium)
          .fontColor('#FCD34D')
          .backgroundColor(this.insetBg())
          .borderRadius(11)
          .border({ width: 1, color: this.lineColor() })
          .layoutWeight(1)
          .onClick(() => this.askAction('restore', item.id))
        Button('删除')
          .height(38)
          .fontSize(12)
          .fontColor(this.textSub())
          .backgroundColor(this.insetBg())
          .borderRadius(11)
          .padding({ left: 12, right: 12 })
          .onClick(() => this.askAction('delete', item.id))
      }
      .width('100%')
    }
    .width('100%')
    .padding(15)
    .backgroundColor(this.cardBg())
    .borderRadius(18)
    .border({ width: 1, color: this.lineColor() })
    .margin({ bottom: 11 })
  }

  @Builder
  diffOverlay() {
    Column() {
      Row({ space: 12 }) {
        Button('←')
          .width(40)
          .height(40)
          .fontSize(17)
          .fontColor(this.textMain())
          .backgroundColor(this.cardBg())
          .borderRadius(20)
          .border({ width: 1, color: this.lineColor() })
          .padding(0)
          .onClick(() => {
            this.showDiff = false;
          })
        Column({ space: 2 }) {
          Text('与当前项目对比')
            .fontSize(22)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.textMain())
          Text('快照 ' + this.formatTime(this.diff.createdAt) +
            (this.diff.note.length > 0 ? ' · ' + this.diff.note : ''))
            .fontSize(11)
            .fontColor(this.textSub())
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
        }
        .alignItems(HorizontalAlign.Start)
        .layoutWeight(1)
      }
      .width('100%')
      .padding({ left: 18, right: 18, top: 18, bottom: 12 })
      .alignItems(VerticalAlign.Center)

      if (this.diff.files.length === 0) {
        Column({ space: 8 }) {
          Text('✓')
            .fontSize(36)
            .fontColor('#34D399')
          Text('当前项目与该快照一致')
            .fontSize(17)
            .fontWeight(FontWeight.Medium)
            .fontColor(this.textMain())
          Text(this.diff.unchanged.toString() + ' 个文本文件内容相同，没有需要恢复的改动。')
            .fontSize(12)
            .fontColor(this.textSub())
        }
        .width('100%')
        .layoutWeight(1)
        .justifyContent(FlexAlign.Center)
      } else {
        Row({ space: 8 }) {
          Text(this.diff.files.length.toString() + ' 个文件变更')
            .fontSize(12)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.textMain())
          Text('+' + this.diff.addedLines.toString())
            .fontSize(12)
            .fontWeight(FontWeight.Bold)
            .fontColor('#34D399')
          Text('−' + this.diff.removedLines.toString())
            .fontSize(12)
            .fontWeight(FontWeight.Bold)
            .fontColor('#F87171')
          Blank()
          Text('未变更 ' + this.diff.unchanged.toString())
            .fontSize(11)
            .fontColor(this.textSub())
        }
        .width('100%')
        .padding({ left: 20, right: 20, bottom: 8 })

        Scroll() {
          Column() {
            ForEach(this.diff.files, (file: SnapshotDiffFile) => {
              Column({ space: 8 }) {
                Row({ space: 8 }) {
                  Text(this.changeLabel(file.change))
                    .fontSize(10)
                    .fontWeight(FontWeight.Bold)
                    .fontColor('#0B1120')
                    .backgroundColor(this.changeColor(file.change))
                    .padding({ left: 7, right: 7, top: 2, bottom: 2 })
                    .borderRadius(6)
                  Text(file.path)
                    .fontSize(12.5)
                    .fontWeight(FontWeight.Medium)
                    .fontColor(this.textMain())
                    .layoutWeight(1)
                    .maxLines(2)
                    .textOverflow({ overflow: TextOverflow.Ellipsis })
                  Text('+' + file.added.toString() + ' −' + file.removed.toString())
                    .fontSize(11)
                    .fontColor(this.textSub())
                }
                .width('100%')
                .alignItems(VerticalAlign.Center)

                if (file.lines.length === 0) {
                  Text('行内容相同，仅有换行符或空白差异；恢复会写回快照原内容。')
                    .fontSize(11)
                    .fontColor(this.textSub())
                    .width('100%')
                } else {
                  Column({ space: 0 }) {
                    ForEach(file.lines, (line: SnapshotDiffLine, index: number) => {
                      Row({ space: 4 }) {
                        Text(line.kind === '…' ? '⋯' : line.kind)
                          .width(18)
                          .fontSize(11)
                          .fontWeight(FontWeight.Bold)
                          .fontColor(this.diffLineColor(line.kind))
                        Text(line.text)
                          .fontSize(11)
                          .fontFamily('monospace')
                          .lineHeight(17)
                          .fontColor(this.diffLineColor(line.kind))
                          .layoutWeight(1)
                      }
                      .width('100%')
                      .alignItems(VerticalAlign.Top)
                      .padding({ left: 8, right: 8, top: 2, bottom: 2 })
                      .backgroundColor(this.lineBg(line.kind))
                    }, (line: SnapshotDiffLine, index: number) => index.toString() + '|' + line.kind + '|' + line.text)
                  }
                  .width('100%')
                  .padding({ top: 4, bottom: 4 })
                  .backgroundColor(this.insetBg())
                  .borderRadius(10)
                }
                if (file.truncated) {
                  Text('差异预览已截断；上方数字为完整变更统计。')
                    .fontSize(10.5)
                    .fontColor(this.textSub())
                }
              }
              .width('100%')
              .padding(13)
              .backgroundColor(this.cardBg())
              .borderRadius(15)
              .border({ width: 1, color: this.lineColor() })
              .margin({ bottom: 11 })
              .alignItems(HorizontalAlign.Start)
            }, (file: SnapshotDiffFile) => file.path)
          }
          .width('100%')
          .padding({ left: 16, right: 16, bottom: 14 })
        }
        .layoutWeight(1)
        .width('100%')
        .scrollBar(BarState.Off)
        .edgeEffect(EdgeEffect.Spring)
      }

      Row({ space: 10 }) {
        Button('返回列表')
          .height(44)
          .fontSize(13)
          .fontColor(this.textMain())
          .backgroundColor(this.cardBg())
          .borderRadius(13)
          .border({ width: 1, color: this.lineColor() })
          .layoutWeight(1)
          .onClick(() => {
            this.showDiff = false;
          })
        Button('恢复到这个快照')
          .height(44)
          .fontSize(13)
          .fontWeight(FontWeight.Bold)
          .fontColor('#FFFFFF')
          .backgroundColor('#B45309')
          .borderRadius(13)
          .layoutWeight(1.1)
          .enabled(this.diff.files.length > 0)
          .opacity(this.diff.files.length > 0 ? 1 : 0.45)
          .onClick(() => this.askAction('restore', this.diff.snapshotId))
      }
      .width('100%')
      .padding({ left: 16, right: 16, top: 10, bottom: 18 })
      .backgroundColor(this.cardBg())
      .border({ width: { top: 1 }, color: this.lineColor() })
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.panelBg())
    .zIndex(2)
  }

  @Builder
  confirmOverlay() {
    Stack() {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#AA000000')
      Column({ space: 12 }) {
        Text(this.pendingAction === 'restore' ? '恢复到这个快照？' : '删除这个快照？')
          .fontSize(20)
          .fontWeight(FontWeight.Bold)
          .fontColor(this.textMain())
          .width('100%')
        Text(this.pendingAction === 'restore'
          ? '将把当前项目的文本文件写回该快照，并移除快照中不存在的文本文件。二进制、图片、字体及被忽略的依赖目录保持不动；恢复不会删除快照本身。恢复前建议先为当前状态建立快照。'
          : '删除后无法恢复此快照。不会影响当前项目文件。')
          .fontSize(13)
          .lineHeight(22)
          .fontColor(this.textSub())
          .width('100%')
        Row({ space: 10 }) {
          Button('取消')
            .height(44)
            .fontSize(14)
            .fontColor(this.textMain())
            .backgroundColor(this.cardBg())
            .borderRadius(13)
            .border({ width: 1, color: this.lineColor() })
            .layoutWeight(1)
            .onClick(() => this.cancelPending())
          Button(this.pendingAction === 'restore' ? '确认恢复' : '确认删除')
            .height(44)
            .fontSize(14)
            .fontWeight(FontWeight.Bold)
            .fontColor('#FFFFFF')
            .backgroundColor(this.pendingAction === 'restore' ? '#B45309' : '#B91C1C')
            .borderRadius(13)
            .layoutWeight(1)
            .onClick(() => this.confirmPending())
        }
        .width('100%')
        .margin({ top: 4 })
      }
      .width('88%')
      .constraintSize({ maxWidth: 480 })
      .padding(22)
      .backgroundColor(this.panelBg())
      .borderRadius(22)
      .border({ width: 1, color: this.lineColor() })
      .shadow({ radius: 30, color: '#66000000', offsetX: 0, offsetY: 10 })
      .alignItems(HorizontalAlign.Start)
    }
    .width('100%')
    .height('100%')
    .alignContent(Alignment.Center)
    .zIndex(5)
  }

  build() {
    Stack() {
      Column() {
        Row({ space: 13 }) {
          Button('←')
            .width(42)
            .height(42)
            .fontSize(18)
            .fontColor(this.textMain())
            .backgroundColor(this.cardBg())
            .borderRadius(21)
            .border({ width: 1, color: this.lineColor() })
            .padding(0)
            .onClick(() => this.onClose())
          Column({ space: 2 }) {
            Text('版本快照')
              .fontSize(25)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.textMain())
            Text(this.projectName + ' · 离线保存在应用沙箱，随时可回滚')
              .fontSize(12)
              .fontColor(this.textSub())
              .maxLines(1)
              .textOverflow({ overflow: TextOverflow.Ellipsis })
          }
          .alignItems(HorizontalAlign.Start)
          .layoutWeight(1)
          Text('原生 ArkTS')
            .fontSize(10)
            .fontWeight(FontWeight.Medium)
            .fontColor('#A7F3D0')
            .backgroundColor('#1F3B3A')
            .padding({ left: 9, right: 9, top: 5, bottom: 5 })
            .borderRadius(999)
        }
        .width('100%')
        .alignItems(VerticalAlign.Center)
        .padding({ top: 20, bottom: 12 })

        Scroll() {
          Column() {
            Column({ space: 5 }) {
              Text(this.backupHint())
                .fontSize(12)
                .lineHeight(19)
                .fontColor(this.hintColor())
                .width('100%')
            }
            .width('100%')
            .padding({ left: 14, right: 14, top: 11, bottom: 11 })
            .backgroundColor(this.darkMode ? '#122239' : '#EFF6FF')
            .borderRadius(13)
            .margin({ bottom: 13 })

            Column({ space: 10 }) {
              Text('为当前版本建立快照')
                .fontSize(16)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.textMain())
                .width('100%')
              Text('保存当前项目的全部文本文件（不含 project.json；图片/字体等二进制保持原样不备份）。每个项目最多保留 20 个快照。')
                .fontSize(11.5)
                .lineHeight(19)
                .fontColor(this.textSub())
                .width('100%')
              Row({ space: 8 }) {
                TextInput({ text: this.note, placeholder: '备注（选填），例如：改版前基线' })
                  .height(42)
                  .fontSize(13)
                  .fontColor(this.textMain())
                  .placeholderColor(this.textSub())
                  .backgroundColor(this.insetBg())
                  .borderRadius(12)
                  .layoutWeight(1)
                  .onChange((value: string) => {
                    this.note = value;
                  })
                Button(this.busy ? '处理中…' : '建立快照')
                  .height(42)
                  .fontSize(13)
                  .fontWeight(FontWeight.Bold)
                  .fontColor('#FFFFFF')
                  .backgroundColor('#2563EB')
                  .borderRadius(12)
                  .enabled(!this.busy)
                  .padding({ left: 16, right: 16 })
                  .onClick(() => this.createSnapshot())
              }
              .width('100%')
            }
            .width('100%')
            .padding(15)
            .backgroundColor(this.cardBg())
            .borderRadius(18)
            .border({ width: 1, color: this.lineColor() })
            .margin({ bottom: 14 })

            if (this.message.length > 0) {
              Text(this.message)
                .fontSize(12)
                .lineHeight(19)
                .fontColor(this.messageIsError ? '#FCA5A5' : '#6EE7B7')
                .width('100%')
                .padding({ left: 13, right: 13, top: 10, bottom: 10 })
                .backgroundColor(this.messageIsError ? '#2D1820' : '#102B24')
                .borderRadius(12)
                .margin({ bottom: 12 })
            }

            Row() {
              Text('历史版本')
                .fontSize(16)
                .fontWeight(FontWeight.Bold)
                .fontColor(this.textMain())
              Blank()
              Text(this.snapshots.length.toString() + ' / 20')
                .fontSize(11)
                .fontColor(this.textSub())
            }
            .width('100%')
            .margin({ bottom: 10 })
            .padding({ left: 2, right: 2 })

            if (this.snapshots.length === 0) {
              Column({ space: 9 }) {
                Text('◷')
                  .fontSize(38)
                  .fontColor(this.textSub())
                Text('还没有历史版本')
                  .fontSize(15)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.textMain())
                Text('点击上方「建立快照」，给当前项目存一个可随时对比与恢复的版本。')
                  .fontSize(12)
                  .lineHeight(19)
                  .fontColor(this.textSub())
                  .textAlign(TextAlign.Center)
              }
              .width('100%')
              .padding({ top: 36, bottom: 36, left: 24, right: 24 })
            } else {
              ForEach(this.snapshots, (item: SnapshotSummary) => {
                this.snapshotCard(item)
              }, (item: SnapshotSummary) => item.id)
            }
          }
          .width('100%')
          .padding({ top: 4, bottom: 24 })
          .alignItems(HorizontalAlign.Start)
        }
        .layoutWeight(1)
        .width('100%')
        .scrollBar(BarState.Off)
        .edgeEffect(EdgeEffect.Spring)
      }
      .width('100%')
      .height('100%')
      .padding({ left: 18, right: 18 })
      .constraintSize({ maxWidth: 860 })
      .backgroundColor(this.panelBg())

      if (this.showDiff) {
        Column() {
          this.diffOverlay()
        }
        .width('100%')
        .height('100%')
        .constraintSize({ maxWidth: 860 })
        .backgroundColor(this.panelBg())
      }

      if (this.pendingAction.length > 0) {
        this.confirmOverlay()
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.panelBg())
  }
}
