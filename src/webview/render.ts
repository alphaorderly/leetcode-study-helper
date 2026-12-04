import type {
  CurrentProblemSnapshot,
  ExtensionSnapshot,
  TelemetrySettingsSnapshot,
} from '../shared/contracts';
import { element } from './components/dom';
import { onboardingModel } from './state/onboardingModel';
import { hasRepositories, listChromeHidden } from './state/shellModel';
import type { PostMessage, UiState, ViewContext } from './state/viewTypes';
import { CurrentProblemViewRenderer } from './views/currentProblemView';
import { renderProblemList } from './views/problemListView';
import {
  closeSettingsPanel,
  renderSettings,
  updateSettingsBusy,
  updateTelemetrySettings,
} from './views/settingsView';
import { renderOnboarding } from './views/onboardingView';
import {
  renderBusyBanner,
  renderControls,
  renderIssues,
  renderLintAction,
  renderViewTabs,
  type ControlsHandle,
} from './views/shellView';
import { renderSubmissionView } from './views/submissionView';

export type { GroupingMode, StatusFilter } from './state/problemViewModel';
export type { PostMessage, UiState, ViewMode } from './state/viewTypes';

/**
 * 브라우저에서 루트 DOM과 재사용 영역을 소유하는 렌더러입니다.
 * 전체 스냅샷은 관련 영역을 다시 그리고, 현재 문제 전용 메시지는 목록·제출 입력을 보존합니다.
 * UiState는 이벤트 핸들러와 공유하는 가변 객체이며 ExtensionSnapshot은 새 값으로 교체합니다.
 * 현재 문제 설명·러너 DOM의 별도 재사용은 CurrentProblemViewRenderer에 위임합니다.
 */
export class WebviewRenderer {
  private readonly onboardingRegion = element('div', 'app-region app-notices-region');
  private readonly settingsRegion = element('div', 'app-region app-settings-region');
  private readonly lintRegion = element('div', 'app-region app-lint-region');
  private readonly tabsRegion = element('div', 'app-region app-tabs-region');
  private readonly busyRegion = element('div', 'app-region app-busy-region');
  private readonly controlsRegion = element('div', 'app-region app-controls-region');
  private readonly contentRegion = element('div', 'app-region app-content-region');
  private readonly issuesRegion = element('div', 'app-region app-issues-region');
  private readonly controls: ControlsHandle;
  private readonly currentProblemView = new CurrentProblemViewRenderer();
  private state: ExtensionSnapshot | undefined;
  private settingsSignature: string | undefined;

  /** UI 상태와 전송 함수를 보관하고 재사용할 화면 영역을 구성합니다. */
  constructor(
    private readonly root: HTMLElement,
    private readonly ui: UiState,
    private readonly post: PostMessage,
  ) {
    this.controls = renderControls(ui, () => this.renderList());
    this.controlsRegion.append(this.controls.element);
    this.contentRegion.id = 'app-content-panel';
    this.root.replaceChildren(
      this.onboardingRegion,
      this.settingsRegion,
      this.lintRegion,
      this.tabsRegion,
      this.busyRegion,
      this.controlsRegion,
      this.contentRegion,
      this.issuesRegion,
    );
  }

  /** 렌더 함수에 넘길 현재 스냅샷·UI 상태와 전송 함수입니다. */
  private context(): ViewContext | undefined {
    if (!this.state) {
      return undefined;
    }
    return { state: this.state, ui: this.ui, post: this.post };
  }

  /** 전체 스냅샷을 교체하고 표시 영역과 작업 중 상태를 갱신합니다. */
  updateState(state: ExtensionSnapshot): void {
    this.state = state;
    if (!state.currentProblem && this.ui.viewMode === 'currentProblem') {
      this.ui.viewMode = 'list';
    }
    if (this.ui.pendingSettingsClose && state.nickname) {
      this.ui.pendingSettingsClose = false;
      this.ui.settingsOpen = false;
      closeSettingsPanel(this.settingsRegion);
    }
    this.renderSettings();
    this.renderLint();
    this.renderOnboarding();
    this.renderBusyBanner();
    this.renderControlsVisibility();
    this.renderTabs();
    this.renderContent();
    this.renderIssues();
    this.updateBusyAttribute();
  }

  /**
   * runner 결과처럼 자주 도착하는 부분 변경을 반영합니다. 전체 updateState로 대체하면
   * 제출 입력과 목록 DOM을 불필요하게 교체합니다. 현재 풀이가 사라진 경우에는 목록 탭으로 복귀합니다.
   */
  updateCurrentProblem(currentProblem: CurrentProblemSnapshot | undefined): void {
    if (!this.state) {
      return;
    }
    this.state = { ...this.state, currentProblem };
    if (!currentProblem && this.ui.viewMode === 'currentProblem') {
      this.ui.viewMode = 'list';
      this.renderOnboarding();
      this.renderControlsVisibility();
      this.renderTabs();
      this.renderContent();
      return;
    }
    this.renderTabs();
    if (this.ui.viewMode === 'currentProblem' && currentProblem) {
      const context = this.context();
      if (context) {
        this.renderCurrentProblem(currentProblem, context);
      }
    } else if (this.ui.viewMode === 'list' && !currentProblem && !this.contentRegion.firstChild) {
      this.renderList();
    }
  }

  /** 동의 설정만 변경하고 닉네임·언어·커밋 입력 및 화면 위치를 그대로 보존합니다. */
  updateTelemetryState(telemetry: TelemetrySettingsSnapshot): void {
    if (!this.state) {
      return;
    }
    this.state = { ...this.state, telemetry };
    updateTelemetrySettings(this.settingsRegion, telemetry);
  }

  /** 작업 중 상태가 달라졌을 때 관련 컨트롤과 진행 배너·현재 화면을 갱신합니다. */
  updateBusy(busy: boolean, label?: string): void {
    const nextLabel = busy ? label : undefined;
    if (this.ui.busy === busy && this.ui.busyLabel === nextLabel) {
      return;
    }
    if (!busy && this.ui.pendingSettingsClose) {
      this.ui.pendingSettingsClose = false;
    }
    this.ui.busy = busy;
    this.ui.busyLabel = nextLabel;
    this.renderSettings();
    this.renderLint();
    this.renderOnboarding();
    this.renderBusyBanner();
    this.renderTabs();
    this.renderContent();
    this.updateBusyAttribute();
  }

  /** 설정 값이 바뀐 경우만 폼을 교체하고 저장소·진행 상태 갱신에서는 입력과 클릭을 유지합니다. */
  private renderSettings(): void {
    const context = this.context();
    if (!context) {
      this.settingsSignature = undefined;
      this.settingsRegion.replaceChildren();
      return;
    }
    if (!onboardingModel(context.state, context.ui.submissionRepository).showSettings) {
      this.settingsSignature = undefined;
      this.settingsRegion.replaceChildren();
      return;
    }
    const signature = JSON.stringify([
      context.state.nickname,
      context.state.preferredLanguage,
      context.state.languages,
    ]);
    if (signature !== this.settingsSignature) {
      this.settingsSignature = signature;
      this.settingsRegion.replaceChildren(renderSettings(context));
      return;
    }
    updateTelemetrySettings(
      this.settingsRegion,
      context.state.telemetry ?? { enabled: false, effectiveEnabled: false },
    );
    updateSettingsBusy(this.settingsRegion, context.ui.busy);
  }

  /** 저장소가 있을 때 파일 끝 줄 추가 외부 보조 버튼을 갱신합니다. */
  private renderLint(): void {
    const context = this.context();
    this.lintRegion.replaceChildren(
      ...(context && hasRepositories(this.state) ? [renderLintAction(context)] : []),
    );
  }

  /** 열린 폴더 종류와 시작 단계에 맞는 온보딩 안내를 갱신합니다. 상태가 없으면 비웁니다. */
  private renderOnboarding(): void {
    const context = this.context();
    this.onboardingRegion.replaceChildren(
      ...(context
        ? renderOnboarding(context, onboardingModel(context.state, context.ui.submissionRepository))
        : []),
    );
  }

  /** 진행 중인 작업 안내 문구를 표시하거나 비웁니다. */
  private renderBusyBanner(): void {
    const banner = renderBusyBanner(this.ui);
    this.busyRegion.replaceChildren(...(banner ? [banner] : []));
  }

  /** 저장소가 없거나 목록 탭이 아니면 목록 검색·필터 컨트롤을 숨깁니다. */
  private renderControlsVisibility(): void {
    this.controlsRegion.hidden = !hasRepositories(this.state) || listChromeHidden(this.ui);
  }

  /** 현재 문제와 저장소 상태에 맞춰 탭 영역과 선택 동작을 갱신합니다. */
  private renderTabs(): void {
    const context = this.context();
    this.tabsRegion.replaceChildren(
      ...(context && hasRepositories(this.state)
        ? [
            renderViewTabs(this.state?.currentProblem, context, () => {
              this.renderOnboarding();
              this.renderControlsVisibility();
              this.renderTabs();
              this.renderContent();
            }),
          ]
        : []),
    );
  }

  /** 선택한 탭에 맞춰 제출·현재 문제·문제 목록 화면을 표시합니다. */
  private renderContent(): void {
    const context = this.context();
    if (!context || !hasRepositories(this.state)) {
      this.contentRegion.removeAttribute('role');
      this.contentRegion.replaceChildren();
      return;
    }
    this.contentRegion.setAttribute('role', 'tabpanel');
    this.renderControlsVisibility();
    if (this.ui.viewMode === 'submission') {
      this.contentRegion.replaceChildren(
        renderSubmissionView(context, () => {
          this.renderOnboarding();
          this.renderTabs();
          this.renderContent();
        }),
      );
      return;
    }
    if (this.ui.viewMode === 'currentProblem' && context.state.currentProblem) {
      this.renderCurrentProblem(context.state.currentProblem, context);
      return;
    }
    this.renderList();
  }

  /** 검색어와 필터 상태를 초기화하고 컨트롤과 목록을 함께 다시 그립니다. */
  private resetFilters(): void {
    this.ui.query = '';
    this.ui.filter = 'all';
    this.ui.unpushedOnly = false;
    this.controls.sync();
    this.renderList();
  }

  /** 목록 탭이 활성 상태일 때만 필터가 적용된 문제 목록으로 본문을 교체합니다. */
  private renderList(): void {
    const context = this.context();
    if (!context || !hasRepositories(this.state) || this.ui.viewMode !== 'list') {
      return;
    }
    this.contentRegion.replaceChildren(...renderProblemList(context, () => this.resetFilters()));
  }

  /** 현재 문제 렌더러가 보존한 본문·실행 영역을 콘텐츠 영역에 연결합니다. */
  private renderCurrentProblem(currentProblem: CurrentProblemSnapshot, context: ViewContext): void {
    this.contentRegion.replaceChildren(this.currentProblemView.render(currentProblem, context));
  }

  /** 루트별 탐색 오류를 안내 문구로 변환해 오류 영역을 갱신합니다. */
  private renderIssues(): void {
    this.issuesRegion.replaceChildren(...renderIssues(this.state));
  }

  /** UI 작업 중 여부에 맞춰 루트 요소의 aria-busy 속성을 설정하거나 제거합니다. */
  private updateBusyAttribute(): void {
    if (this.ui.busy) {
      this.root.setAttribute('aria-busy', 'true');
    } else {
      this.root.removeAttribute('aria-busy');
    }
  }
}

const renderers = new WeakMap<HTMLElement, WebviewRenderer>();

/** 루트별 렌더러를 재사용해 전체 상태를 반영합니다. 최초 UI 상태와 전송 함수를 유지합니다. */
export function renderApp(
  root: HTMLElement,
  state: ExtensionSnapshot,
  ui: UiState,
  post: PostMessage,
): void {
  let renderer = renderers.get(root);
  if (!renderer) {
    renderer = new WebviewRenderer(root, ui, post);
    renderers.set(root, renderer);
  }
  renderer.updateState(state);
}
