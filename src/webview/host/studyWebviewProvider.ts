import * as vscode from 'vscode';
import type {
  ExtensionSnapshot,
  ExtensionToWebviewMessage,
  OnboardingAction,
  TelemetrySettingsSnapshot,
  WebviewToExtensionMessage,
} from '../../shared/contracts';
import type { StudyController } from '../../application/studyController';

/** 동의 상태 표시와 변경만 웹뷰에 제공하는 통계 서비스 경계입니다. */
export interface TelemetrySettingsPort {
  readonly state: TelemetrySettingsSnapshot;
  readonly onDidChangeState: vscode.Event<TelemetrySettingsSnapshot>;
  /** 닉네임·언어 설정과 독립적으로 사용 통계 동의를 저장합니다. */
  setEnabled(enabled: boolean): Promise<void>;
  /** 저장소와 설정의 현재 상태를 관측하고 최초 보기 열림을 알립니다. */
  observe(snapshot: ExtensionSnapshot, options?: { viewOpened?: boolean }): void | Promise<void>;
}

const DISABLED_TELEMETRY: TelemetrySettingsSnapshot = {
  enabled: false,
  effectiveEnabled: false,
};

/** 웹뷰의 스크립트 허용 nonce로 사용할 32자리 영숫자 문자열을 생성합니다. */
function nonce(): string {
  const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from({ length: 32 }, () =>
    characters.charAt(Math.floor(Math.random() * characters.length)),
  ).join('');
}

const ONBOARDING_ACTIONS: Record<OnboardingAction, true> = {
  openFolder: true,
  cloneRepository: true,
  openForkPage: true,
  openNestedFolder: true,
  recheck: true,
};

const WEBVIEW_MESSAGE_TYPES: Record<WebviewToExtensionMessage['type'], true> = {
  ready: true,
  saveSettings: true,
  setTelemetryEnabled: true,
  fixAllSolutions: true,
  openSolution: true,
  openOtherSolution: true,
  openProblem: true,
  openAnswer: true,
  loadCurrentProblem: true,
  runCurrentSolution: true,
  cancelCurrentRun: true,
  openPythonSettings: true,
  deleteSolution: true,
  createSolution: true,
  stageSolution: true,
  unstageSolution: true,
  commitActiveWeek: true,
  pushActiveWeek: true,
  openPullRequest: true,
  syncFork: true,
  discardOtherTrackedChanges: true,
  returnToMainAndSync: true,
  prepareNextWeek: true,
  preparationAction: true,
  refreshSubmission: true,
  signInGitHub: true,
  onboarding: true,
};

/** 온보딩 동작이 알려진 종류인지, target이 있으면 문자열인지 확인합니다. */
function isOnboardingMessage(value: object): boolean {
  const { action, target } = value as { action?: unknown; target?: unknown };
  return (
    typeof action === 'string' &&
    Object.hasOwn(ONBOARDING_ACTIONS, action) &&
    (target === undefined || typeof target === 'string')
  );
}

/** 알려진 메시지 종류를 확인하고 사용 통계 설정은 boolean 값만, 온보딩은 알려진 동작만 허용합니다. */
function isWebviewMessage(value: unknown): value is WebviewToExtensionMessage {
  if (typeof value !== 'object' || value === null || !('type' in value)) {
    return false;
  }
  const type = (value as { type?: unknown }).type;
  return (
    typeof type === 'string' &&
    Object.hasOwn(WEBVIEW_MESSAGE_TYPES, type) &&
    (type !== 'setTelemetryEnabled' ||
      ('enabled' in value && typeof value.enabled === 'boolean')) &&
    (type !== 'onboarding' || isOnboardingMessage(value))
  );
}

/**
 * 확장 호스트와 브라우저 웹뷰 사이의 메시지 경계입니다. VS Code API 호출은 컨트롤러에
 * 위임하고 전체·현재 문제 변경을 다른 메시지로 게시합니다.
 * 생성 시 컨트롤러 이벤트를 구독하고 dispose에서 해당 구독을 해제합니다.
 */
export class StudyWebviewProvider implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private readonly changeSubscriptions: vscode.Disposable[];
  /** 진행 중인 작업별 안내 문구 스택입니다. 동시 실행 중 앞선 작업 종료로 busy가 풀리지 않게 관리합니다. */
  private readonly busyOperations: Array<{ id: number; label?: string }> = [];
  private nextBusyId = 1;

  /** 컨트롤러의 전체·현재 문제 변경을 웹뷰 메시지 전송에 연결합니다. */
  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly controller: StudyController,
    private readonly telemetry?: TelemetrySettingsPort,
  ) {
    this.changeSubscriptions = [
      controller.onDidChange((state) => {
        this.observeTelemetry(state);
        void this.post({ type: 'state', state: this.withTelemetry(state) });
      }),
      controller.onDidChangeCurrentProblem((currentProblem) => {
        void this.post({ type: 'currentProblem', currentProblem });
      }),
    ];
    if (telemetry) {
      this.changeSubscriptions.push(
        telemetry.onDidChangeState((state) => {
          void this.post({ type: 'telemetryState', state });
        }),
      );
    }
  }

  /** 웹뷰의 리소스·스크립트 옵션과 HTML을 설정하고 수신 메시지를 명령에 연결합니다. */
  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'dist'),
        vscode.Uri.joinPath(this.extensionUri, 'media'),
      ],
    };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: unknown) => {
      if (isWebviewMessage(message)) {
        void this.handleMessage(message);
      }
    });
  }

  /**
   * 모든 풀이 파일 끝의 줄바꿈을 정리하고 결과를 알립니다.
   * 웹뷰 버튼과 보기 메뉴·명령 팔레트 모두 같은 작업 중 표시를 사용하며 실패는 VS Code 오류 알림으로 표시합니다.
   */
  async fixAllSolutions(): Promise<void> {
    try {
      const result = await this.withBusy(
        () => this.controller.fixAllSolutions(),
        '파일 끝 줄을 정리하는 중…',
      );
      if (result.checked === 0) {
        await vscode.window.showInformationMessage('정리할 풀이 파일이 없습니다.');
        return;
      }
      const passed = result.checked - result.fixed;
      const ignored = result.ignored > 0 ? `, ${result.ignored}개 제외` : '';
      await vscode.window.showInformationMessage(
        `파일 끝 줄 정리 완료: ${result.fixed}개 수정, ${passed}개 통과${ignored}`,
      );
    } catch (error) {
      await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
  }

  /** 컨트롤러의 화면 상태 변경 구독을 해제합니다. */
  dispose(): void {
    for (const subscription of this.changeSubscriptions) {
      subscription.dispose();
    }
  }

  /**
   * 메시지 종류를 컨트롤러 명령에 대응시킵니다. 긴 작업은 withBusy로 감싸 화면 버튼에
   * 진행 여부를 전달합니다. 현재 문제 분석·실행은 자체 runner 상태를 사용합니다.
   * 컨트롤러가 던진 오류는 VS Code 알림으로 표시하고 메시지 수신 Promise 밖으로 전파하지 않습니다.
   */
  private async handleMessage(message: WebviewToExtensionMessage): Promise<void> {
    try {
      switch (message.type) {
        case 'ready': {
          await this.controller.getState();
          this.observeTelemetry(this.controller.currentSnapshot, true);
          await this.post({
            type: 'state',
            state: this.withTelemetry(this.controller.currentSnapshot),
          });
          break;
        }
        case 'setTelemetryEnabled':
          try {
            await this.telemetry?.setEnabled(message.enabled);
          } finally {
            await this.post({
              type: 'telemetryState',
              state: this.telemetry?.state ?? DISABLED_TELEMETRY,
            });
          }
          break;
        case 'saveSettings':
          await this.withBusy(
            () => this.controller.saveSettings(message.nickname, message.preferredLanguage),
            '설정을 적용하는 중…',
          );
          break;
        case 'fixAllSolutions':
          await this.fixAllSolutions();
          break;
        case 'openSolution':
          await this.controller.openSolution(message.uri);
          break;
        case 'openOtherSolution':
          await this.withBusy(() =>
            this.controller.openOtherSolution(message.rootUri, message.slug),
          );
          break;
        case 'openProblem':
          await this.controller.openProblem(message.slug);
          break;
        case 'openAnswer':
          await this.controller.openAnswer(message.rootUri, message.slug);
          break;
        case 'loadCurrentProblem':
          await this.controller.loadCurrentProblem();
          break;
        case 'runCurrentSolution':
          await this.controller.runCurrentSolution(message.candidateId);
          break;
        case 'cancelCurrentRun':
          this.controller.cancelCurrentRun();
          break;
        case 'openPythonSettings':
          await this.controller.openPythonSettings();
          break;
        case 'deleteSolution':
          await this.withBusy(() => this.controller.deleteSolution(message.uri));
          break;
        case 'createSolution':
          await this.withBusy(() => this.controller.createSolution(message.rootUri, message.slug));
          break;
        case 'stageSolution':
          await this.withBusy(
            () => this.controller.stageSolution(message.uri),
            '커밋에 추가하는 중…',
          );
          break;
        case 'unstageSolution':
          await this.withBusy(
            () => this.controller.unstageSolution(message.uri),
            '커밋에서 빼는 중…',
          );
          break;
        case 'commitActiveWeek': {
          const result = await this.withBusy(
            () => this.controller.commitActiveWeek(message.rootUri, message.message),
            '커밋을 만드는 중…',
          );
          if (result?.fixedLineEndings) {
            await vscode.window.showInformationMessage(
              `커밋 완료: 풀이 파일 ${result.fixedLineEndings}개의 끝 줄을 자동으로 정리했습니다.`,
            );
          }
          break;
        }
        case 'pushActiveWeek':
          await this.withBusy(
            () => this.controller.pushActiveWeek(message.rootUri),
            'origin에 push하는 중…',
          );
          break;
        case 'openPullRequest':
          await this.controller.openPullRequest(message.rootUri);
          break;
        case 'syncFork':
          await this.withBusy(
            () => this.controller.syncFork(message.rootUri),
            '포크를 동기화하는 중…',
          );
          break;
        case 'discardOtherTrackedChanges':
          await this.withBusy(
            () => this.controller.discardOtherTrackedChanges(message.rootUri),
            '변경 사항을 되돌리는 중…',
          );
          break;
        case 'returnToMainAndSync':
          await this.withBusy(
            () => this.controller.returnToMainAndSync(message.rootUri),
            '다음 주차를 준비하는 중…',
          );
          break;
        case 'prepareNextWeek':
          await this.withBusy(
            () => this.controller.prepareNextWeek(message.rootUri),
            '다음 주차를 준비하는 중…',
          );
          break;
        case 'preparationAction':
          await this.withBusy(
            () =>
              this.controller.preparationAction(
                message.rootUri,
                message.operationId,
                message.action,
              ),
            '준비 작업을 처리하는 중…',
          );
          break;
        case 'refreshSubmission':
          await this.withBusy(
            () => this.controller.refreshSubmission(),
            '제출 상태를 새로고침하는 중…',
          );
          break;
        case 'signInGitHub':
          await this.withBusy(() => this.controller.signInGitHub(), 'GitHub에 로그인하는 중…');
          break;
        case 'onboarding':
          await this.withBusy(() =>
            this.controller.handleOnboardingAction(message.action, message.target),
          );
          break;
      }
    } catch (error) {
      await vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
  }

  /** 컨트롤러 상태를 바꾸지 않고 사용 통계 설정의 표시 상태를 덧붙입니다. */
  private withTelemetry(state: ExtensionSnapshot): ExtensionSnapshot {
    return { ...state, telemetry: this.telemetry?.state ?? DISABLED_TELEMETRY };
  }

  /** 통계 관측 실패가 화면 표시와 사용자 명령으로 전파되지 않도록 분리합니다. */
  private observeTelemetry(state: ExtensionSnapshot, viewOpened = false): void {
    try {
      const observed = this.telemetry?.observe(state, { viewOpened });
      if (observed) {
        void observed.catch(() => {});
      }
    } catch {
      // 통계 관측은 사용자 작업과 화면 표시를 중단하지 않습니다.
    }
  }

  /**
   * 웹뷰에 작업 중 표시를 참조 카운트로 전달하고 마지막 작업 종료 시 해제합니다.
   * 동시 실행 중 먼저 끝난 작업이 나머지 작업의 진행 표시를 조기 해제하지 않도록 보호합니다.
   */
  private async withBusy<T>(action: () => Promise<T>, label?: string): Promise<T> {
    const id = this.nextBusyId++;
    this.busyOperations.push({ id, label });
    await this.postBusyState();
    try {
      return await action();
    } finally {
      const index = this.busyOperations.findIndex((entry) => entry.id === id);
      if (index !== -1) {
        this.busyOperations.splice(index, 1);
      }
      await this.postBusyState();
    }
  }

  /** 활성 작업 스택을 기준으로 최신 busy 여부와 대표 안내 문구를 웹뷰에 전송합니다. */
  private async postBusyState(): Promise<void> {
    if (this.busyOperations.length === 0) {
      await this.post({ type: 'busy', value: false });
      return;
    }
    const label = [...this.busyOperations].reverse().find((entry) => entry.label)?.label;
    await this.post(label ? { type: 'busy', value: true, label } : { type: 'busy', value: true });
  }

  /** 웹뷰가 있으면 메시지를 보내고 없으면 전송을 건너뜁니다. */
  private async post(message: ExtensionToWebviewMessage): Promise<boolean> {
    const webview = this.view?.webview;
    if (!webview) {
      return false;
    }
    return await webview.postMessage(message);
  }

  /** 확장 리소스 URI와 CSP nonce를 포함한 웹뷰 HTML을 생성합니다. */
  private html(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview.js'),
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.extensionUri, 'media', 'webview.css'),
    );
    const scriptNonce = nonce();

    return `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource}; script-src 'nonce-${scriptNonce}';">
    <link rel="stylesheet" href="${styleUri}">
    <title>리트코드 스터디 도우미</title>
  </head>
  <body>
    <main id="app" aria-busy="true">
      <div class="loading-state loading-state-page" role="status" aria-live="polite">
        <span class="loading-spinner" aria-hidden="true"></span>
        <span class="loading-copy">
          <strong class="loading-title">스터디 데이터를 불러오는 중…</strong>
          <span class="loading-description">워크스페이스의 문제와 풀이를 확인하고 있습니다.</span>
        </span>
      </div>
    </main>
    <script nonce="${scriptNonce}" src="${scriptUri}"></script>
  </body>
</html>`;
  }
}
