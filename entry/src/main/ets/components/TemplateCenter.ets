import { ProjectMeta } from '../common/Protocol';
import { WebStudioService } from '../service/WebStudioService';
import { STUDIO_TEMPLATES, TemplateInfo, findStudioTemplate, templateCategories } from '../templates/TemplateCatalog';

/**
 * 原生模板中心（纯 ArkTS / ArkUI）。
 *
 * 与 Web 内核解耦：目录来自 TemplateCatalog，读写由 WebStudioService 完成。
 * 后续做原生网页设计教学时，可以把 templateCard / detailOverlay 拆成独立教学组件。
 */
@Component
export struct TemplateCenter {
  darkMode: boolean = true;
  onClose: () => void = () => {};
  onCreated: (project: ProjectMeta) => void = () => {};
  @State query: string = '';
  @State category: string = '全部';
  @State selectedId: string = '';
  @State projectName: string = '';
  @State errorMessage: string = '';
  @State creating: boolean = false;

  private service: WebStudioService = WebStudioService.getInstance();

  private filteredTemplates(): TemplateInfo[] {
    const q = this.query.trim().toLowerCase();
    const out: TemplateInfo[] = [];
    for (const item of STUDIO_TEMPLATES) {
      if (this.category !== '全部' && item.category !== this.category) {
        continue;
      }
      if (q.length > 0) {
        const haystack = (item.name + ' ' + item.summary + ' ' + item.tags.join(' ') + ' ' +
          item.category + ' ' + item.level + ' ' + item.lesson).toLowerCase();
        if (!haystack.includes(q)) {
          continue;
        }
      }
      out.push(item);
    }
    return out;
  }

  private selectedInfo(): TemplateInfo {
    const tpl = findStudioTemplate(this.selectedId);
    return tpl !== null ? tpl : STUDIO_TEMPLATES[0];
  }

  private defaultProjectName(): string {
    const tpl = this.selectedInfo();
    return tpl.id === 'blank' ? '未命名项目' : tpl.name + '项目';
  }

  private previewResource(key: string): Resource {
    if (key === 'landing') {
      return $r('app.media.template_landing');
    }
    if (key === 'portfolio') {
      return $r('app.media.template_portfolio');
    }
    if (key === 'resume') {
      return $r('app.media.template_resume');
    }
    if (key === 'pricing') {
      return $r('app.media.template_pricing');
    }
    return $r('app.media.template_event');
  }

  private panelBg(): string {
    return this.darkMode ? '#0B1120' : '#F5F7FB';
  }

  private cardBg(): string {
    return this.darkMode ? '#141F32' : '#FFFFFF';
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

  private searchBg(): string {
    return this.darkMode ? '#111A2B' : '#FFFFFF';
  }

  private openDetail(item: TemplateInfo): void {
    this.selectedId = item.id;
    this.projectName = '';
    this.errorMessage = '';
  }

  private createSelected(): void {
    if (this.creating || this.selectedId.length === 0) {
      return;
    }
    const tpl = this.selectedInfo();
    this.creating = true;
    this.errorMessage = '';
    const typed = this.projectName.trim();
    const name = typed.length > 0 ? typed : this.defaultProjectName();
    try {
      const meta = this.service.createFromTemplate(name, tpl.id);
      this.creating = false;
      this.selectedId = '';
      this.onCreated(meta);
    } catch (e) {
      const err = e as Error;
      this.creating = false;
      this.errorMessage = '创建失败：' + (err && err.message ? err.message : '请稍后重试');
    }
  }

  @Builder
  templateCard(item: TemplateInfo) {
    Column() {
      Stack({ alignContent: Alignment.Center }) {
        if (item.preview.length > 0) {
          Image(this.previewResource(item.preview))
            .width('100%')
            .height('100%')
            .objectFit(ImageFit.Cover)
            .onClick(() => this.openDetail(item))
        } else {
          Column({ space: 6 }) {
            Text('</>')
              .fontSize(30)
              .fontWeight(FontWeight.Bold)
              .fontColor('#CBD5E1')
            Text('从空白画布开始')
              .fontSize(11)
              .fontColor('#94A3B8')
          }
          .width('100%')
          .height('100%')
          .justifyContent(FlexAlign.Center)
          .backgroundColor('#111827')
          .linearGradient({
            angle: 145,
            colors: [
              ['#1E293B', 0],
              ['#0F172A', 0.62],
              ['#1E1B4B', 1]
            ]
          })
        }
        Row() {
          Text(item.category)
            .fontSize(10)
            .fontWeight(FontWeight.Medium)
            .fontColor('#F8FAFC')
            .backgroundColor('#B30B1120')
            .padding({ left: 9, right: 9, top: 4, bottom: 4 })
            .borderRadius(8)
          Blank()
          Text(item.level)
            .fontSize(10)
            .fontColor('#F8FAFC')
            .backgroundColor('#990B1120')
            .padding({ left: 8, right: 8, top: 4, bottom: 4 })
            .borderRadius(8)
        }
        .width('100%')
        .padding(10)
        .alignItems(VerticalAlign.Top)
      }
      .width('100%')
      .aspectRatio(16 / 10)
      .borderRadius(15)
      .clip(true)
      .backgroundColor('#111827')
      .border({ width: 1, color: this.lineColor() })
      .onClick(() => this.openDetail(item))

      Column({ space: 5 }) {
        Row() {
          Text(item.name)
            .fontSize(16)
            .fontWeight(FontWeight.Bold)
            .fontColor(this.textMain())
            .maxLines(1)
            .textOverflow({ overflow: TextOverflow.Ellipsis })
            .layoutWeight(1)
            .onClick(() => this.openDetail(item))
          Text('→')
            .fontSize(15)
            .fontColor(item.accent)
            .onClick(() => this.openDetail(item))
        }
        .width('100%')
        .alignItems(VerticalAlign.Center)
        .onClick(() => this.openDetail(item))

        Text(item.summary)
          .fontSize(11.5)
          .fontColor(this.textSub())
          .lineHeight(18)
          .maxLines(2)
          .textOverflow({ overflow: TextOverflow.Ellipsis })
          .width('100%')
          .onClick(() => this.openDetail(item))
      }
      .padding({ left: 4, right: 4, top: 11, bottom: 8 })
      .width('100%')
      .alignItems(HorizontalAlign.Start)
      .onClick(() => this.openDetail(item))
    }
    .width('48.5%')
    .padding(10)
    .backgroundColor(this.cardBg())
    .borderRadius(20)
    .border({ width: 1, color: this.lineColor() })
    .margin({ bottom: 14 })
    .onClick(() => this.openDetail(item))
  }

  @Builder
  detailOverlay() {
    Stack() {
      Column()
        .width('100%')
        .height('100%')
        .backgroundColor('#99000000')
      Column() {
        Scroll() {
          Column({ space: 14 }) {
            Stack({ alignContent: Alignment.Center }) {
              if (this.selectedInfo().preview.length > 0) {
                Image(this.previewResource(this.selectedInfo().preview))
                  .width('100%')
                  .height('100%')
                  .objectFit(ImageFit.Cover)
              } else {
                Column({ space: 10 }) {
                  Text('</>')
                    .fontSize(52)
                    .fontWeight(FontWeight.Bold)
                    .fontColor('#CBD5E1')
                  Text('空白页面 · 从结构开始写')
                    .fontSize(14)
                    .fontColor('#CBD5E1')
                }
                .justifyContent(FlexAlign.Center)
                .width('100%')
                .height('100%')
                .linearGradient({
                  angle: 145,
                  colors: [
                    ['#1E293B', 0],
                    ['#0F172A', 0.62],
                    ['#1E1B4B', 1]
                  ]
                })
              }
              Text(this.selectedInfo().category + ' · ' + this.selectedInfo().level)
                .fontSize(11)
                .fontColor('#F8FAFC')
                .backgroundColor('#B30B1120')
                .padding({ left: 10, right: 10, top: 5, bottom: 5 })
                .borderRadius(10)
                .position({ x: 12, y: 12 })
            }
            .width('100%')
            .aspectRatio(16 / 9)
            .borderRadius(18)
            .clip(true)
            .backgroundColor('#111827')

            Text(this.selectedInfo().name)
              .fontSize(25)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.textMain())
              .width('100%')

            Text(this.selectedInfo().summary)
              .fontSize(14)
              .lineHeight(23)
              .fontColor(this.textSub())
              .width('100%')

            Text('“' + this.selectedInfo().lesson + '”')
              .fontSize(13)
              .lineHeight(22)
              .fontColor(this.selectedInfo().accent)
              .width('100%')

            Flex({ wrap: FlexWrap.Wrap }) {
              ForEach(this.selectedInfo().tags, (tag: string) => {
                Text('#' + tag)
                  .fontSize(11)
                  .fontColor(this.selectedInfo().accent)
                  .backgroundColor(this.darkMode ? '#1C2A40' : '#F1F5F9')
                  .padding({ left: 10, right: 10, top: 5, bottom: 5 })
                  .borderRadius(999)
                  .margin({ right: 7, bottom: 7 })
              }, (tag: string) => tag)
            }
            .width('100%')

            Text('教学要点')
              .fontSize(13)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.textMain())
              .margin({ top: 4 })
              .width('100%')

            ForEach(this.selectedInfo().points, (point: string, index: number) => {
              Row({ space: 10 }) {
                Text((index + 1).toString())
                  .fontSize(11)
                  .fontWeight(FontWeight.Bold)
                  .fontColor(this.selectedInfo().accent)
                  .width(24)
                  .height(24)
                  .textAlign(TextAlign.Center)
                  .backgroundColor(this.darkMode ? '#1C2A40' : '#EEF2F8')
                  .borderRadius(12)
                Text(point)
                  .fontSize(13)
                  .lineHeight(21)
                  .fontColor(this.textMain())
                  .layoutWeight(1)
              }
              .width('100%')
              .alignItems(VerticalAlign.Top)
            }, (point: string) => point)

            Text('包含文件 · ' + this.selectedInfo().files.length + ' 个')
              .fontSize(13)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.textMain())
              .margin({ top: 6 })
              .width('100%')

            ForEach(this.selectedInfo().files, (file: string) => {
              Text(file)
                .fontSize(12)
                .fontColor(this.textSub())
                .width('100%')
            }, (file: string) => file)

            Text('所有模板为原创离线代码：无外链字体、图片或运行库，创建后可在编辑器里自由修改。')
              .fontSize(11)
              .lineHeight(18)
              .fontColor(this.textSub())
              .width('100%')
              .margin({ bottom: 4 })
          }
          .width('100%')
          .padding({ left: 22, right: 22, top: 22, bottom: 10 })
          .alignItems(HorizontalAlign.Start)
        }
        .layoutWeight(1)
        .width('100%')
        .scrollBar(BarState.Off)
        .edgeEffect(EdgeEffect.Spring)

        Column({ space: 9 }) {
          if (this.errorMessage.length > 0) {
            Text(this.errorMessage)
              .fontSize(12)
              .fontColor('#FCA5A5')
              .width('100%')
          }
          TextInput({ text: this.projectName, placeholder: '项目名称（留空则命名为「' + this.defaultProjectName() + '」）' })
            .height(46)
            .fontSize(14)
            .fontColor(this.textMain())
            .placeholderColor(this.textSub())
            .backgroundColor(this.searchBg())
            .borderRadius(13)
            .border({ width: 1, color: this.lineColor() })
            .onChange((value: string) => {
              this.projectName = value;
            })
          Row({ space: 10 }) {
            Button('返回')
              .height(46)
              .layoutWeight(1)
              .fontSize(14)
              .fontColor(this.textMain())
              .backgroundColor(this.cardBg())
              .borderRadius(14)
              .border({ width: 1, color: this.lineColor() })
              .onClick(() => {
                this.selectedId = '';
              })
            Button(this.creating ? '正在创建…' : '用此模板创建并打开')
              .height(46)
              .layoutWeight(1.45)
              .fontSize(14)
              .fontWeight(FontWeight.Bold)
              .fontColor('#FFFFFF')
              .backgroundColor(this.selectedInfo().accent)
              .borderRadius(14)
              .enabled(!this.creating)
              .onClick(() => this.createSelected())
          }
          .width('100%')
        }
        .width('100%')
        .padding({ left: 22, right: 22, top: 10, bottom: 20 })
        .backgroundColor(this.cardBg())
        .border({ width: { top: 1 }, color: this.lineColor() })
      }
      .width('94%')
      .height('91%')
      .constraintSize({ maxWidth: 760 })
      .backgroundColor(this.panelBg())
      .borderRadius(26)
      .clip(true)
      .border({ width: 1, color: this.lineColor() })
      .shadow({ radius: 36, color: '#66000000', offsetX: 0, offsetY: 12 })
      .margin({ top: 8 })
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
            Text('模板中心')
              .fontSize(25)
              .fontWeight(FontWeight.Bold)
              .fontColor(this.textMain())
            Text('从一张好模板开始 · 全部离线 · 创建后可自由修改')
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
        .padding({ top: 20, bottom: 14 })

        Row({ space: 10 }) {
          TextInput({ text: this.query, placeholder: '搜索模板、标签或场景' })
            .height(44)
            .fontSize(14)
            .fontColor(this.textMain())
            .placeholderColor(this.textSub())
            .backgroundColor(this.cardBg())
            .borderRadius(14)
            .border({ width: 1, color: this.lineColor() })
            .padding({ left: 15, right: 15 })
            .layoutWeight(1)
            .onChange((value: string) => {
              this.query = value;
            })
          Text(this.filteredTemplates().length.toString() + ' / ' + STUDIO_TEMPLATES.length.toString())
            .fontSize(12)
            .fontColor(this.textSub())
        }
        .width('100%')

        Scroll() {
          Row({ space: 8 }) {
            ForEach(templateCategories(), (cat: string) => {
              Text(cat)
                .fontSize(13)
                .fontWeight(this.category === cat ? FontWeight.Bold : FontWeight.Regular)
                .fontColor(this.category === cat ? '#FFFFFF' : this.textSub())
                .backgroundColor(this.category === cat ? '#2563EB' : this.cardBg())
                .border({ width: 1, color: this.category === cat ? '#2563EB' : this.lineColor() })
                .padding({ left: 15, right: 15, top: 8, bottom: 8 })
                .borderRadius(999)
                .onClick(() => {
                  this.category = cat;
                })
            }, (cat: string) => cat)
          }
          .padding({ right: 4 })
        }
        .scrollable(ScrollDirection.Horizontal)
        .scrollBar(BarState.Off)
        .width('100%')
        .height(42)
        .margin({ top: 12 })

        Scroll() {
          Column({ space: 0 }) {
            if (this.filteredTemplates().length === 0) {
              Column({ space: 10 }) {
                Text('⌕')
                  .fontSize(42)
                  .fontColor(this.textSub())
                Text('没有找到匹配的模板')
                  .fontSize(16)
                  .fontWeight(FontWeight.Medium)
                  .fontColor(this.textMain())
                Text('换个关键词，或点击「全部」查看所有模板')
                  .fontSize(12)
                  .fontColor(this.textSub())
                Button('清除筛选')
                  .height(36)
                  .fontSize(12)
                  .fontColor(this.textMain())
                  .backgroundColor(this.cardBg())
                  .borderRadius(12)
                  .border({ width: 1, color: this.lineColor() })
                  .onClick(() => {
                    this.query = '';
                    this.category = '全部';
                  })
              }
              .width('100%')
              .padding({ top: 60, bottom: 40 })
              .alignItems(HorizontalAlign.Center)
            }

            Flex({ wrap: FlexWrap.Wrap, justifyContent: FlexAlign.SpaceBetween }) {
              ForEach(this.filteredTemplates(), (item: TemplateInfo) => {
                this.templateCard(item)
              }, (item: TemplateInfo) => item.id)
            }
            .width('100%')

            Text('全部模板均为原创离线代码，无外部图片 / 字体 / CDN。屏幕加载的是静态预览图，真实效果请在创建后的实时预览中查看。')
              .fontSize(11)
              .lineHeight(18)
              .fontColor(this.textSub())
              .width('100%')
              .padding({ left: 4, right: 4, bottom: 12 })
              .alignSelf(ItemAlign.Start)
          }
          .width('100%')
          .padding({ top: 14, bottom: 12 })
        }
        .layoutWeight(1)
        .width('100%')
        .scrollBar(BarState.Off)
        .edgeEffect(EdgeEffect.Spring)
      }
      .width('100%')
      .height('100%')
      .padding({ left: 20, right: 20 })
      .constraintSize({ maxWidth: 1040 })
      .backgroundColor(this.panelBg())

      if (this.selectedId.length > 0) {
        this.detailOverlay()
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.panelBg())
  }
}
