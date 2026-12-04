import type { CurrentProblemSnapshot, ExtensionSnapshot } from '../../shared/contracts';
import type { UiState } from './viewTypes';

/** 워크스페이스에 표시할 저장소가 있는지 판별합니다. */
export function hasRepositories(state: ExtensionSnapshot | undefined): boolean {
  return (state?.repositories.length ?? 0) > 0;
}

/** 파일 끝 줄 정리 버튼의 비활성 여부와 안내 문구를 계산합니다. */
export function lintActionModel(
  state: ExtensionSnapshot,
  ui: UiState,
): { disabled: boolean; title: string; count: number } {
  const count = state.repositories
    .flatMap(({ problems }) => problems)
    .flatMap(({ solutions }) => solutions)
    .filter(({ name }) => !name.endsWith('.md')).length;
  const disabled = ui.busy || !state.workspaceTrusted || count === 0;
  if (!state.workspaceTrusted) {
    return { disabled, title: '파일을 수정하려면 워크스페이스를 신뢰해야 합니다.', count };
  }
  if (count === 0) {
    return { disabled, title: '정리할 풀이 파일이 없습니다.', count };
  }
  return {
    disabled,
    title: '모든 풀이 파일 끝의 줄바꿈을 정리합니다. (.md 제외)',
    count,
  };
}

/** 현재 문제 탭의 비활성 여부와 안내 문구를 반환합니다. */
export function currentProblemTabModel(currentProblem: CurrentProblemSnapshot | undefined): {
  disabled: boolean;
  title?: string;
} {
  if (!currentProblem) {
    return { disabled: true, title: '풀이 파일을 열면 현재 문제를 볼 수 있습니다.' };
  }
  return { disabled: false };
}

/** 목록 탭이 아닐 때 검색·필터 컨트롤을 숨길지 반환합니다. */
export function listChromeHidden(ui: UiState): boolean {
  return ui.viewMode !== 'list';
}
