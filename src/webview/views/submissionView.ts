import type { PreparationAction, RepositorySnapshot } from '../../shared/contracts';
import { actionButton } from '../components/controls';
import { element } from '../components/dom';
import {
  resolveSubmissionRepository,
  submissionHeaderActions,
} from '../state/submissionGraphModel';
import type { ViewContext } from '../state/viewTypes';
import { renderSubmissionGraph } from './submissionGraph';
import { weekTag } from '../../shared/studyWeek';

/** 저장소의 제출 단계별 풀이 수 중 0이 아닌 단계만 화면 요약 항목으로 만듭니다. 항목이 없으면 생략합니다. */
function renderSubmissionSummary(repository: RepositorySnapshot): HTMLElement | undefined {
  const summary = repository.submission?.summary;
  if (!summary) {
    return undefined;
  }
  const entries = [
    ['충돌', summary.conflict ?? 0, 'conflict'],
    ['작성 중', summary.working, 'working'],
    ['커밋 준비', summary.staged, 'staged'],
    ['push 필요', summary.pushNeeded, 'push-needed'],
    ['PR 필요', summary.prNeeded ?? 0, 'pr-needed'],
    ['PR 진행', summary.prPending, 'pr-pending'],
    ['동기화 필요', summary.syncNeeded ?? 0, 'sync-needed'],
    ['병합 완료', summary.merged, 'merged'],
  ] as const;
  const nonZero = entries.filter(([, count]) => count > 0);
  if (nonZero.length === 0) {
    return undefined;
  }
  const region = element('div', 'submission-summary');
  for (const [label, count, className] of nonZero) {
    const item = element('span', `submission-summary-item ${className}`);
    item.append(
      element('span', 'submission-summary-count', String(count)),
      element('span', 'submission-summary-label', label),
    );
    region.append(item);
  }
  return region;
}

/** 제출 새로고침·포크 동기화·main 복귀 버튼 중 표시할 것만 현재 허용 상태와 명령을 연결합니다. */
function renderSubmissionActions(
  repository: RepositorySnapshot,
  { ui, post }: ViewContext,
  hideMergedNextWeek: boolean,
): HTMLElement {
  const actions = element('div', 'submission-view-actions');
  const model = submissionHeaderActions(repository, ui);
  const className = 'secondary-button submission-header-button';
  const returnAction =
    hideMergedNextWeek && model.returnToMain?.message.type === 'prepareNextWeek'
      ? undefined
      : model.returnToMain;
  for (const action of [model.refresh, model.sync, returnAction]) {
    if (action) {
      actions.append(
        actionButton({
          className,
          label: action.label,
          disabled: action.disabled,
          title: action.title,
          onClick: () => post(action.message),
        }),
      );
    }
  }
  return actions;
}

/**
 * UI에서 선택한 루트를 모델로 해석해 해당 저장소의 제출 그래프를 그립니다.
 * 선택이 사라졌으면 검증된 포크 또는 첫 저장소로 대체합니다. 저장소 전환은 ui와 렌더 콜백을
 * 통해 반영하며 이 함수가 Git 상태를 직접 조회하거나 변경하지 않습니다.
 */
export function renderSubmissionView(context: ViewContext, rerender: () => void): HTMLElement {
  const { state, ui } = context;
  const section = element('section', 'submission-view');
  const repositories = state.repositories;
  const repository = resolveSubmissionRepository(repositories, ui.submissionRepository);
  if (!repository) {
    section.append(element('p', 'empty-state', '제출할 저장소가 없습니다.'));
    return section;
  }
  ui.submissionRepository = repository.rootUri;

  const submission = repository.submission;
  const preparation = submission?.preparation;
  const showMergedBanner = Boolean(submission?.mergedCurrentBranch && !preparation?.completed);

  const header = element('div', 'submission-view-header');
  const titleGroup = element('div', 'submission-view-title-group');
  const titleRow = element('div', 'submission-view-title-row');
  titleRow.append(element('h2', 'submission-view-title', '주차별 제출'));
  if (submission?.branch) {
    const branchBadge = element('span', 'submission-branch-badge', submission.branch);
    branchBadge.title = `현재 Git 브랜치: ${submission.branch}`;
    titleRow.append(branchBadge);
  }
  titleGroup.append(
    titleRow,
    element('p', 'submission-view-description', '커밋에 추가한 풀이만 병합 전까지 표시됩니다.'),
  );
  header.append(titleGroup, renderSubmissionActions(repository, context, showMergedBanner));
  section.append(header);

  if (repositories.length > 1) {
    const select = element('select', 'select-input submission-repository-select');
    select.setAttribute('aria-label', '제출 저장소');
    for (const item of repositories) {
      const option = element('option', undefined, item.name);
      option.value = item.rootUri;
      option.selected = item.rootUri === repository.rootUri;
      select.append(option);
    }
    select.addEventListener('change', () => {
      ui.submissionRepository = select.value;
      rerender();
    });
    section.append(select);
  }

  if (preparation) {
    const panel = element('div', 'submission-preparation-card');
    const phases: Record<string, string> = {
      preserve: '작업 보관',
      main: 'main 준비',
      sync: '공식 main 동기화',
      push: 'origin 반영',
      target: '다음 주차 브랜치 준비',
      apply: '풀이 이동',
      applying: '풀이 이동·충돌 확인',
      done: '준비 완료',
      cancelled: '원본 복원 완료',
    };
    panel.append(
      element('h3', 'submission-card-title', phases[preparation.phase] ?? '다음 주차 준비'),
    );
    panel.append(
      element(
        'p',
        'submission-card-text',
        `${preparation.sourceBranch} → ${preparation.targetWeek !== undefined ? weekTag(preparation.targetWeek) : 'main'} · 보관 파일 ${preparation.files.length}개`,
      ),
    );
    if (preparation.error) panel.append(element('p', 'issue', preparation.error));
    /** 보관 작업 ID와 저장소를 명령에 고정하고 역할별 버튼 스타일을 적용합니다. */
    const button = (label: string, action: PreparationAction, className = 'secondary-button') =>
      actionButton({
        label,
        className,
        disabled: ui.busy,
        onClick: () =>
          context.post({
            type: 'preparationAction',
            rootUri: repository.rootUri,
            operationId: preparation.id,
            action,
          }),
      });
    const actionsRow = element('div', 'submission-card-actions');
    if (!preparation.completed) {
      if (preparation.conflicts.length) {
        actionsRow.append(
          button(`충돌 해결 (${preparation.conflicts.length})`, 'conflicts', 'primary-button'),
        );
      }
      actionsRow.append(
        button(
          preparation.error ? '해결 후 계속 / 재시도' : '계속',
          'continue',
          preparation.conflicts.length ? 'secondary-button' : 'primary-button',
        ),
      );
      if (preparation.phase === 'target' && preparation.targetWeek !== undefined) {
        actionsRow.append(button('기존 주차 작업 열기', 'existingWeek'));
      }
      actionsRow.append(button('취소하고 원본 복원', 'cancel', 'danger-button'));
    }
    actionsRow.append(button('보관함 열기', 'shelf'));
    if (preparation.completed) actionsRow.append(button('보관 기록 정리', 'cleanup'));
    panel.append(actionsRow);
    section.append(panel);
  }

  if (showMergedBanner) {
    const banner = element('div', 'submission-merged-card');
    banner.append(
      element('strong', 'submission-card-title', '이번 주차 PR이 병합되었습니다'),
      element(
        'p',
        'submission-card-text',
        '작성 중인 풀이를 보존하고 main을 최신 상태로 동기화한 뒤 다음 주차를 시작할 수 있습니다.',
      ),
      actionButton({
        className: 'primary-button submission-action-button',
        label: '다음 주차 준비',
        disabled: ui.busy || Boolean(preparation && !preparation.completed),
        onClick: () => context.post({ type: 'prepareNextWeek', rootUri: repository.rootUri }),
      }),
    );
    section.append(banner);
  }

  const summary = renderSubmissionSummary(repository);
  if (summary) {
    section.append(summary);
  }
  section.append(renderSubmissionGraph(repository, context));
  return section;
}
