import * as fs from 'node:fs';
import * as path from 'node:path';
import { redact } from '../core/logger';
import type { LoginStatus } from '../core/types';

/** Small JSON file the test side writes so the runner can see login status and BLOCKED reasons. */
export class ResultRecorder {
  private data: {
    testCaseId: string;
    loginStatus: LoginStatus;
    dashboardVerified: boolean;
    loginError: string;
    blockedReason: string;
    steps: string[];
  };

  constructor(
    private readonly file: string,
    testCaseId: string,
  ) {
    this.data = { testCaseId, loginStatus: 'NOT_RUN', dashboardVerified: false, loginError: '', blockedReason: '', steps: [] };
  }

  login(status: LoginStatus, error = ''): void {
    this.data.loginStatus = status;
    this.data.dashboardVerified = status === 'PASSED';
    this.data.loginError = redact(error);
    this.flush();
  }
  blocked(reason: string): void {
    this.data.blockedReason = redact(reason);
    this.flush();
  }
  step(name: string): void {
    this.data.steps.push(name);
    this.flush();
  }
  flush(): void {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }
}
