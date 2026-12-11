/** An error the service worker hands to a page to report (service-worker/report.ts → ./report). */
export interface WorkerReport {
  type: 'error-report';
  where: string;
  level: 'warn' | 'error';
  message: string;
  stack?: string;
}
