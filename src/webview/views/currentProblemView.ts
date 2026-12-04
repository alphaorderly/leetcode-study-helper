import DOMPurify from 'dompurify';
import type { CurrentProblemSnapshot } from '../../shared/contracts';
import { actionButton } from '../components/controls';
import { element, renderLoadingState } from '../components/dom';
import { stageIcon } from '../components/icons';
import { difficultyClass, difficultyLabel } from '../state/problemViewModel';
import { problemDetailView, pythonRunnerView } from '../state/currentProblemModel';
import { stageAction } from '../state/problemCardModel';
import { gitStatusLabel, gitStatusTitle } from '../state/solutionStatus';
import type { PostMessage, UiState, ViewContext } from '../state/viewTypes';

/** LeetCode 문제 페이지 열기 메시지를 보내는 버튼을 생성합니다. */
function renderProblemPageButton(slug: string, label: string, post: PostMessage): HTMLElement {
  return actionButton({
    className: 'problem-page-button',
    label,
    onClick: () => post({ type: 'openProblem', slug }),
  });
}

/** 출력이 있을 때만 접을 수 있는 진단 출력 영역을 만들고 열림 상태를 보존합니다. */
function renderRunnerOutput(
  label: string,
  value: string | undefined,
  detailKey: string,
  ui: UiState,
): HTMLElement | undefined {
  if (!value) {
    return undefined;
  }
  const openMap = ui.openDetails ?? (ui.openDetails = {});
  const details = element('details', 'runner-output');
  if (openMap[detailKey]) {
    details.open = true;
  }
  details.addEventListener('toggle', () => {
    openMap[detailKey] = details.open;
  });
  details.append(element('summary', undefined, label), element('pre', undefined, value));
  return details;
}

/** 현재 편집 중인 풀이 파일의 이름·제출 상태와 빠른 스테이징 버튼을 표시합니다. */
function renderActiveSolutionBar(
  currentProblem: CurrentProblemSnapshot,
  context: ViewContext,
): HTMLElement | undefined {
  const { state, ui, post } = context;
  const repository = state.repositories.find(({ rootUri }) => rootUri === currentProblem.rootUri);
  if (!repository) {
    return undefined;
  }
  const problem = repository.problems.find(({ slug }) => slug === currentProblem.slug);
  const solution =
    problem?.solutions.find(({ uri }) => uri === currentProblem.solution.uri) ??
    currentProblem.solution;
  const bar = element('div', 'current-solution-bar');
  const info = element('div', 'current-solution-info');
  const name = element('span', 'current-solution-name', solution.name);
  name.title = solution.name;
  const status = element(
    'span',
    `solution-git-status ${solution.submissionStatus ?? solution.gitStatus}`,
    gitStatusLabel(solution, repository),
  );
  status.title = gitStatusTitle(solution, repository);
  info.append(name, status);
  bar.append(info);

  if (repository.submission?.fork.status === 'verified') {
    const action = stageAction(
      solution,
      currentProblem.slug,
      repository,
      problem?.week,
      state,
      ui.busy,
    );
    if (action) {
      const stageButton = actionButton({
        className: `stage-button stage-${action.kind}`,
        disabled: action.disabled,
        ariaLabel: action.ariaLabel,
        tooltip: action.tooltip,
        onClick: () =>
          post({
            type: action.kind === 'remove' ? 'unstageSolution' : 'stageSolution',
            uri: action.uri,
          }),
      });
      stageButton.append(stageIcon(action.kind));
      bar.append(stageButton);
    }
  }
  return bar;
}

/** 분석·실행 상태에 맞는 후보 선택, 실행·중단 버튼과 Python 테스트 결과를 만듭니다. */
function renderPythonRunner(
  currentProblem: CurrentProblemSnapshot,
  ui: UiState,
  post: PostMessage,
): HTMLElement {
  const view = pythonRunnerView(currentProblem.runner);
  const section = element('section', 'python-runner');
  section.setAttribute('aria-label', '로컬 Python 풀이 테스트');
  section.append(element('h3', 'runner-title', '로컬 Python 풀이 테스트'));

  if (view.kind === 'checking') {
    section.append(
      renderLoadingState(
        '풀이 후보를 분석하는 중…',
        undefined,
        'loading-state-compact runner-state',
      ),
    );
    return section;
  }
  if (view.kind === 'unavailable') {
    const state = element('p', 'runner-state runner-unavailable', view.reason);
    if (view.missingObjects?.length) {
      state.dataset.missingObjects = view.missingObjects.join(',');
    }
    section.append(state);
    return section;
  }
  if (view.kind === 'no-candidates') {
    section.append(element('p', 'runner-state runner-error', view.message));
    return section;
  }

  const uri = currentProblem.solution.uri;
  const savedCandidates = ui.selectedCandidates ?? (ui.selectedCandidates = {});
  const savedId = savedCandidates[uri];
  const initialSelectedId =
    savedId && view.candidates.some(({ id }) => id === savedId)
      ? savedId
      : view.selectedCandidateId;

  const controls = element('div', 'runner-controls');
  const label = element('label', 'field-label', '실행할 풀이');
  label.htmlFor = 'runner-candidate';
  const select = element('select', 'select-input runner-candidate');
  select.id = 'runner-candidate';
  select.disabled = view.running;
  for (const candidate of view.candidates) {
    const option = element('option', undefined, candidate.label);
    option.value = candidate.id;
    option.selected = candidate.id === initialSelectedId;
    select.append(option);
  }
  select.addEventListener('change', () => {
    savedCandidates[uri] = select.value;
  });

  const actionRow = element('div', 'runner-action-row');
  const runButton = actionButton({
    className: 'primary-button runner-button',
    label: view.runLabel,
    disabled: view.running,
    onClick: () => {
      savedCandidates[uri] = select.value;
      post({ type: 'runCurrentSolution', candidateId: select.value });
    },
  });
  actionRow.append(runButton);
  if (view.running) {
    actionRow.append(
      actionButton({
        className: 'secondary-button runner-cancel-button',
        label: '중단',
        onClick: () => post({ type: 'cancelCurrentRun' }),
      }),
    );
  }
  controls.append(label, select, actionRow);
  section.append(controls);

  const result = view.result;
  if (result?.kind === 'running') {
    const running = renderLoadingState(
      '테스트를 실행하는 중…',
      undefined,
      'loading-state-compact runner-state runner-running',
    );
    running.setAttribute('aria-live', 'polite');
    section.append(running);
  } else if (result?.kind === 'passed') {
    const passed = element('p', 'runner-state runner-passed', result.text);
    passed.setAttribute('role', 'status');
    passed.setAttribute('aria-live', 'polite');
    section.append(passed);
  } else if (result?.kind === 'failed') {
    const failure = element('div', 'runner-state runner-failed', result.text);
    failure.setAttribute('role', 'status');
    failure.setAttribute('aria-live', 'polite');
    if (result.assertion) {
      failure.append(element('pre', 'runner-assertion', result.assertion));
    }
    section.append(failure);
  } else if (result?.kind === 'error') {
    const errorEl = element('p', 'runner-state runner-error', result.text);
    errorEl.setAttribute('role', 'alert');
    section.append(errorEl);
    if (result.traceback) {
      const traceback = renderRunnerOutput('오류 상세', result.traceback, `${uri}:traceback`, ui);
      if (traceback) {
        section.append(traceback);
      }
    }
  }

  const stdout = renderRunnerOutput('표준 출력', view.stdout, `${uri}:stdout`, ui);
  const stderr = renderRunnerOutput('오류 출력', view.stderr, `${uri}:stderr`, ui);
  if (stdout) {
    section.append(stdout);
  }
  if (stderr) {
    section.append(stderr);
  }
  return section;
}

const sanitizedProblemContent = new WeakMap<object, string>();

/** 설명 로딩·오류·본문을 렌더링하며 외부 HTML은 정화한 결과를 캐시해 사용합니다. */
function renderCurrentProblemDetail(
  currentProblem: CurrentProblemSnapshot,
  post: PostMessage,
): DocumentFragment {
  const fragment = document.createDocumentFragment();
  const view = problemDetailView(currentProblem);

  if (view.kind === 'loading') {
    fragment.append(renderLoadingState(view.title, view.description, 'loading-state-panel'));
    return fragment;
  }

  if (view.kind === 'error') {
    const state = element('div', 'problem-detail-state problem-detail-error');
    state.append(
      element('p', undefined, view.message),
      renderProblemPageButton(view.slug, 'LeetCode에서 열기', post),
      actionButton({
        className: 'secondary-button',
        label: '다시 시도',
        onClick: () => post({ type: 'loadCurrentProblem' }),
      }),
    );
    fragment.append(state);
    return fragment;
  }

  const { detail } = view;
  const header = element('header', 'problem-detail-header');
  const titleRow = element('div', 'problem-detail-title-row');
  titleRow.append(
    element('h2', 'problem-detail-title', `${detail.questionId}. ${detail.title}`),
    renderProblemPageButton(detail.titleSlug, 'LeetCode에서 열기', post),
  );
  const metadata = element('div', 'problem-detail-metadata');
  metadata.append(
    element(
      'span',
      `difficulty ${difficultyClass(detail.difficulty)}`,
      difficultyLabel(detail.difficulty),
    ),
  );
  for (const tag of detail.topicTags) {
    metadata.append(element('span', 'problem-topic-tag', tag.name));
  }
  header.append(titleRow, metadata);
  fragment.append(header);

  if (view.hideContent) {
    fragment.append(
      element(
        'p',
        'problem-detail-state',
        '이 문제의 본문은 LeetCode에서 공개되지 않습니다. LeetCode 페이지에서 확인해 주세요.',
      ),
    );
    return fragment;
  }

  const content = element('div', 'problem-detail-content');
  let sanitized = sanitizedProblemContent.get(detail);
  if (sanitized === undefined) {
    sanitized = DOMPurify.sanitize(detail.content ?? '', {
      FORBID_TAGS: [
        'script',
        'style',
        'iframe',
        'object',
        'embed',
        'form',
        'input',
        'button',
        'textarea',
        'select',
        'option',
        'svg',
        'math',
      ],
      FORBID_ATTR: ['style', 'href', 'srcset'],
    });
    sanitizedProblemContent.set(detail, sanitized);
  }
  content.innerHTML = sanitized;
  fragment.append(content);
  return fragment;
}

/** 문제 본문이 바뀌었는지 판단할 객체 참조 또는 상태 식별 문자열을 반환합니다. */
function problemDetailIdentity(currentProblem: CurrentProblemSnapshot): unknown {
  if (currentProblem.status === 'loaded') {
    return currentProblem.detail;
  }
  return `${currentProblem.slug}:${currentProblem.status}:${currentProblem.status === 'error' ? currentProblem.message : ''}`;
}

/**
 * 현재 풀이 URI와 설명·러너 identity를 보관하는 브라우저 렌더러입니다.
 * 같은 풀이의 러너만 바뀌면 설명 DOM은 유지하고, 러너 상태가 같으면 후보 선택·출력 펼침도 유지합니다.
 * 상단 풀이 상태 바와 Python 러너를 본문 위에 배치해 스크롤 없이 테스트·스테이징할 수 있습니다.
 */
export class CurrentProblemViewRenderer {
  private uri: string | undefined;
  private section: HTMLElement | undefined;
  private solutionBarRegion: HTMLElement | undefined;
  private detailRegion: HTMLElement | undefined;
  private runnerRegion: HTMLElement | undefined;
  private detailIdentity: unknown;
  private runnerIdentity: unknown;

  /** 같은 풀이의 본문·러너 DOM은 변경된 영역만 교체해 선택 상태와 스크롤을 보존합니다. */
  render(currentProblem: CurrentProblemSnapshot, context: ViewContext): HTMLElement {
    const uri = currentProblem.solution.uri;
    if (this.uri !== uri || !this.section) {
      this.uri = uri;
      this.detailIdentity = undefined;
      this.runnerIdentity = undefined;
      this.section = element('section', 'current-problem');
      this.solutionBarRegion = element('div', 'current-problem-solution-bar');
      this.runnerRegion = element('div', 'current-problem-runner');
      this.detailRegion = element('div', 'current-problem-detail');
      this.section.append(this.solutionBarRegion, this.runnerRegion, this.detailRegion);
    }

    const bar = renderActiveSolutionBar(currentProblem, context);
    this.solutionBarRegion!.replaceChildren(...(bar ? [bar] : []));

    const nextRunnerIdentity = currentProblem.runner;
    if (nextRunnerIdentity !== this.runnerIdentity) {
      this.runnerIdentity = nextRunnerIdentity;
      this.runnerRegion!.replaceChildren(
        renderPythonRunner(currentProblem, context.ui, context.post),
      );
    }

    const identity = problemDetailIdentity(currentProblem);
    if (identity !== this.detailIdentity) {
      this.detailIdentity = identity;
      this.detailRegion!.replaceChildren(renderCurrentProblemDetail(currentProblem, context.post));
    }
    return this.section;
  }
}
