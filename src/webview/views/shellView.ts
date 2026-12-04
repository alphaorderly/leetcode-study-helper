import type { CurrentProblemSnapshot } from '../../shared/contracts';
import { actionButton, toggleGroup } from '../components/controls';
import { element, renderLoadingState } from '../components/dom';
import { newlineIcon } from '../components/icons';
import { currentProblemTabModel, lintActionModel } from '../state/shellModel';
import type { GroupingMode, StatusFilter } from '../state/problemViewModel';
import type { ViewContext, ViewMode } from '../state/viewTypes';

/** 목록 검색·필터 DOM과 외부 초기화 동기화 함수입니다. */
export interface ControlsHandle {
  element: HTMLElement;
  /** UiState 변경을 검색 입력·필터 버튼·체크박스 DOM에 동기화합니다. */
  sync(): void;
}

/** 루트별 탐색 오류를 안내 문구로 변환합니다. */
export function renderIssues(state: ViewContext['state'] | undefined): HTMLElement[] {
  return (
    state?.issues.map((issue) => element('p', 'issue', `${issue.rootName}: ${issue.message}`)) ?? []
  );
}

/** 파일 맨 끝에 줄바꿈을 정리하는 외부 보조 액션 버튼을 만듭니다. */
export function renderLintAction({ state, ui, post }: ViewContext): HTMLElement {
  const model = lintActionModel(state, ui);
  const action = element('section', 'lint-action');
  const button = actionButton({
    className: 'secondary-button lint-button',
    disabled: model.disabled,
    title: model.title,
    onClick: () => post({ type: 'fixAllSolutions' }),
  });
  button.append(newlineIcon(), element('span', 'lint-button-label', '파일 맨 끝에 줄 추가하기'));
  action.append(button);
  return action;
}

/** 진행 중인 호스트 작업의 짧은 상태 배너를 만듭니다. */
export function renderBusyBanner(ui: ViewContext['ui']): HTMLElement | undefined {
  if (!ui.busy || !ui.busyLabel) {
    return undefined;
  }
  const banner = renderLoadingState(ui.busyLabel, undefined, 'loading-state-compact busy-banner');
  banner.setAttribute('aria-live', 'polite');
  return banner;
}

/** 검색·상태 필터·그룹 선택을 UI 상태에 연결하고 변경 시 목록 갱신을 요청합니다. */
export function renderControls(ui: ViewContext['ui'], renderList: () => void): ControlsHandle {
  const controls = element('section', 'controls');
  const searchLabel = element('label', 'sr-only', '문제 검색');
  searchLabel.htmlFor = 'problem-search';
  const search = element('input', 'text-input search-input');
  search.id = 'problem-search';
  search.type = 'search';
  search.placeholder = '문제, 주제, 주차 검색';
  search.value = ui.query;
  search.addEventListener('input', () => {
    ui.query = search.value;
    renderList();
  });

  const unpushedFilter = element('label', 'unpushed-filter');
  const unpushedCheckbox = element('input', 'unpushed-checkbox');
  unpushedCheckbox.type = 'checkbox';
  unpushedCheckbox.checked = ui.unpushedOnly;

  /** 미완료 전용 필터와 미푸시 필터의 모순 상태를 방지하고 DOM을 동기화합니다. */
  const syncUnpushedControl = () => {
    const incompatible = ui.filter === 'incomplete';
    if (incompatible && ui.unpushedOnly) {
      ui.unpushedOnly = false;
    }
    unpushedCheckbox.checked = ui.unpushedOnly;
    unpushedCheckbox.disabled = incompatible;
    unpushedFilter.classList.toggle('is-disabled', incompatible);
    const hint = incompatible ? '풀이가 있는 문제에만 적용할 수 있습니다.' : '';
    unpushedFilter.title = hint;
    unpushedCheckbox.title = hint;
  };

  const tabs = toggleGroup<StatusFilter>({
    options: [
      { value: 'all', label: '전체' },
      { value: 'completed', label: '풀이 있음' },
      { value: 'incomplete', label: '풀이 없음' },
    ],
    value: ui.filter,
    ariaLabel: '풀이 상태 필터',
    groupClass: 'filter-tabs',
    buttonClass: 'filter-button',
    onSelect: (filter) => {
      ui.filter = filter;
      syncUnpushedControl();
      renderList();
    },
  });

  const grouping = element('div', 'grouping-control');
  const groupTabs = toggleGroup<GroupingMode>({
    options: [
      { value: 'week', label: '주차' },
      { value: 'difficulty', label: '난이도' },
    ],
    value: ui.groupBy,
    ariaLabel: '문제 분류 기준',
    groupClass: 'group-tabs',
    buttonClass: 'group-button',
    onSelect: (mode) => {
      ui.groupBy = mode;
      renderList();
    },
  });
  unpushedCheckbox.addEventListener('change', () => {
    ui.unpushedOnly = unpushedCheckbox.checked;
    renderList();
  });
  unpushedFilter.append(unpushedCheckbox, element('span', 'unpushed-filter-label', '미푸시만'));
  grouping.append(groupTabs, unpushedFilter);
  syncUnpushedControl();

  controls.append(searchLabel, search, tabs, grouping);

  /** 외부에서 필터가 초기화된 경우 입력·버튼·체크박스 표시를 함께 맞춥니다. */
  const sync = () => {
    search.value = ui.query;
    for (const button of tabs.querySelectorAll<HTMLButtonElement>('.filter-button')) {
      const active = button.dataset.value === ui.filter;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    for (const button of groupTabs.querySelectorAll<HTMLButtonElement>('.group-button')) {
      const active = button.dataset.value === ui.groupBy;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    }
    syncUnpushedControl();
  };

  return { element: controls, sync };
}

/** 목록·현재 문제·제출 탭을 만들고 탭 선택 시 상태 변경과 갱신을 연결합니다. */
export function renderViewTabs(
  currentProblem: CurrentProblemSnapshot | undefined,
  context: ViewContext,
  rerender: () => void,
): HTMLElement {
  const { ui, post } = context;
  const problemTab = currentProblemTabModel(currentProblem);
  return toggleGroup<ViewMode>({
    options: [
      { value: 'list', label: '리스트', role: 'tab', ariaControls: 'app-content-panel' },
      {
        value: 'currentProblem',
        label: '현재 문제',
        role: 'tab',
        ariaControls: 'app-content-panel',
        disabled: problemTab.disabled,
        title: problemTab.title,
      },
      { value: 'submission', label: '제출', role: 'tab', ariaControls: 'app-content-panel' },
    ],
    value: ui.viewMode,
    ariaLabel: '화면 전환',
    groupClass: 'view-tabs',
    buttonClass: 'view-tab',
    groupRole: 'tablist',
    selectedAttribute: 'aria-selected',
    onSelect: (viewMode) => {
      if (viewMode === 'currentProblem') {
        if (!currentProblem) {
          return;
        }
        ui.viewMode = 'currentProblem';
        rerender();
        if (currentProblem.status === 'idle' || currentProblem.status === 'error') {
          post({ type: 'loadCurrentProblem' });
        }
        return;
      }
      ui.viewMode = viewMode;
      rerender();
      if (viewMode === 'submission') {
        post({ type: 'refreshSubmission' });
      }
    },
  });
}
