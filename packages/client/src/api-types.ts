/**
 * The server's API as types, for `hc<AppType>` (index.ts): every route, what it takes and what it
 * answers. Generated once from the TypeScript server's routes (Hono's `AppType`) when that server
 * was removed (es3wHysd); the Rust server (crates/ensydo-server) keeps this API, and the black-box
 * suite (crates/ensydo-server/ts-tests/api) checks it does. Edit it by hand with the API: a new
 * route is a new `"/path": { $method: { input; output; outputFormat; status } }` entry.
 */
/* eslint-disable @typescript-eslint/no-empty-object-type, @typescript-eslint/no-explicit-any --
   Hono's route types as Hono writes them: `{}` is "no input" to its type machinery. */
import type { FeedbackInboxStatus, SpaceRole, WakeSubscription } from '@ensydo/kernel';
import type { HonoBase } from 'hono/hono-base';
import type { MergeSchemaPath } from 'hono/types';
import type { ContentfulStatusCode, StatusCode } from 'hono/utils/http-status';

type CalendarFetchError =
  | 'invalid_url'
  | 'blocked'
  | 'unreachable'
  | 'timeout'
  | 'too_large'
  | 'too_many_redirects'
  | 'upstream'
  | 'not_calendar';

type LinkTitleError =
  'invalid_url' | 'blocked' | 'unreachable' | 'timeout' | 'too_many_redirects' | 'upstream';

export type AppType = HonoBase<
  {},
  | ({
      '/api/health': {
        $get: {
          input: {};
          output: {
            ok: boolean;
            db: boolean;
          };
          outputFormat: 'json';
          status: 200 | 503;
        };
      };
    } & {
      '/api/version': {
        $get: {
          input: {};
          output: {
            version: string;
            build: number;
            web: string | undefined;
          };
          outputFormat: 'json';
          status: ContentfulStatusCode;
        };
      };
    })
  | MergeSchemaPath<
      {
        '/client-errors': {
          $post:
            | {
                input: {};
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 415;
              }
            | {
                input: {};
                output: null;
                outputFormat: 'body';
                status: 429;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      } & {
        '/problem-reports': {
          $post:
            | {
                input: {};
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {};
                output: null;
                outputFormat: 'body';
                status: 429;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 415;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      } & {
        '/telemetry/v1/:signal': {
          $post:
            | {
                input: {
                  param: {
                    signal: 'traces' | 'metrics';
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 429;
              }
            | {
                input: {
                  param: {
                    signal: 'traces' | 'metrics';
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    signal: 'traces' | 'metrics';
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    signal: 'traces' | 'metrics';
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  param: {
                    signal: 'traces' | 'metrics';
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 415;
              }
            | {
                input: {
                  param: {
                    signal: 'traces' | 'metrics';
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  param: {
                    signal: 'traces' | 'metrics';
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204 | 502;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/usage': {
          $post:
            | {
                input: {};
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {};
                output: null;
                outputFormat: 'body';
                status: 429;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 415;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/auth/methods': {
          $get: {
            input: {};
            output: {
              password: boolean;
              signup: boolean;
              inviteOnly?: boolean | undefined;
              reset?: boolean | undefined;
              passkeyRpId?: string | undefined;
              androidPlay?: boolean | undefined;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/instance': {
          $get: {
            input: {};
            output: {
              operator: {
                name?: string | undefined;
                email?: string | undefined;
              };
              telemetry: 'none' | 'off' | 'on';
              usageStats?: boolean | undefined;
              email: boolean;
              shareInvites?: 'email' | 'admin' | null | undefined;
              discovery?: boolean | undefined;
              files: boolean;
              models?: string | null | undefined;
              fcm: boolean;
              billing?:
                | {
                    prices: {
                      id: 'month' | 'year';
                      amount: number;
                      currency: string;
                    }[];
                    sandbox: boolean;
                    trialDays?: number | undefined;
                    trialKeepDays?: number | undefined;
                    stores?:
                      | {
                          google_play?:
                            | {
                                year?:
                                  | {
                                      product: string;
                                      plan?: string | undefined;
                                    }
                                  | undefined;
                                month?:
                                  | {
                                      product: string;
                                      plan?: string | undefined;
                                    }
                                  | undefined;
                              }
                            | undefined;
                        }
                      | undefined;
                  }
                | null
                | undefined;
              donate?:
                | {
                    url: string;
                  }
                | null
                | undefined;
              feedback?: boolean | undefined;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/auth/password/signup': {
          $post:
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: undefined;
                    device?: undefined;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                    code?: string | undefined;
                    ref?: string | undefined;
                    email: string;
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: undefined;
                    device?: undefined;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                    code?: string | undefined;
                    ref?: string | undefined;
                    email: string;
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: undefined;
                    device?: undefined;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                    code?: string | undefined;
                    ref?: string | undefined;
                    email: string;
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: undefined;
                    device?: undefined;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                    code?: string | undefined;
                    ref?: string | undefined;
                    email: string;
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: undefined;
                    device?: undefined;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                    code?: string | undefined;
                    ref?: string | undefined;
                    email: string;
                    app?: boolean | undefined;
                  };
                };
                output: {
                  device: string;
                  token?: string | undefined;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/auth/password/params': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    email: string;
                  };
                };
                output: {
                  kdf: {
                    alg: 'argon2id13';
                    opslimit: number;
                    memlimit: number;
                  };
                  labels: 1 | 2;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/auth/signup/code': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                    invite?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              };
        };
      } & {
        '/auth/signup/code/check': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                    code: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    email: string;
                    code: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      } & {
        '/auth/email/code': {
          $post:
            | {
                input: {
                  json: {
                    purpose: 'change' | 'confirm';
                    email?: string | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    purpose: 'change' | 'confirm';
                    email?: string | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    purpose: 'change' | 'confirm';
                    email?: string | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    purpose: 'change' | 'confirm';
                    email?: string | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    purpose: 'change' | 'confirm';
                    email?: string | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              };
        };
      } & {
        '/auth/password/login': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                    password: string;
                    oldPassword?: string | undefined;
                    app?: boolean | undefined;
                    device?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    email: string;
                    password: string;
                    oldPassword?: string | undefined;
                    app?: boolean | undefined;
                    device?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              }
            | {
                input: {
                  json: {
                    email: string;
                    password: string;
                    oldPassword?: string | undefined;
                    app?: boolean | undefined;
                    device?: string | undefined;
                  };
                };
                output: {
                  twoStep: string;
                  device: string;
                };
                outputFormat: 'json';
                status: 200;
              }
            | {
                input: {
                  json: {
                    email: string;
                    password: string;
                    oldPassword?: string | undefined;
                    app?: boolean | undefined;
                    device?: string | undefined;
                  };
                };
                output: {
                  device: string;
                  token?: string | undefined;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/auth/two-step': {
          $post:
            | {
                input: {
                  json: {
                    challenge: string;
                    code: string;
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    challenge: string;
                    code: string;
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    challenge: string;
                    code: string;
                    app?: boolean | undefined;
                  };
                };
                output: {
                  backupLeft?: number | undefined;
                  token?: string | undefined;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/auth/password/forgot': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              };
        };
      } & {
        '/auth/password/reset/check': {
          $post:
            | {
                input: {
                  json: {
                    token: string;
                    email: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    token: string;
                    email: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    token: string;
                    email: string;
                  };
                };
                output: {
                  keys: {
                    recovery: {
                      nonce: string;
                      ciphertext: string;
                      labels?: 2 | undefined;
                    };
                    rev: number;
                  } | null;
                  publicKey?: string | null | undefined;
                  passkeys?: number | undefined;
                  twoStep?: boolean | undefined;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/auth/password/reset': {
          $post:
            | {
                input: {
                  json: {
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    code?: string | undefined;
                    startOver?: true | undefined;
                    passkey?: string | undefined;
                    app?: boolean | undefined;
                    token: string;
                    email: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    code?: string | undefined;
                    startOver?: true | undefined;
                    passkey?: string | undefined;
                    app?: boolean | undefined;
                    token: string;
                    email: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    code?: string | undefined;
                    startOver?: true | undefined;
                    passkey?: string | undefined;
                    app?: boolean | undefined;
                    token: string;
                    email: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    code?: string | undefined;
                    startOver?: true | undefined;
                    passkey?: string | undefined;
                    app?: boolean | undefined;
                    token: string;
                    email: string;
                  };
                };
                output: {
                  revoked?:
                    | {
                        apiKeys: number;
                        agents: number;
                        passkeys: number;
                      }
                    | undefined;
                  token?: string | undefined;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/auth/password/change': {
          $post:
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              }
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              };
        };
      } & {
        '/auth/password/strengthen': {
          $post:
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf: {
                      alg: 'argon2id13';
                      opslimit: number;
                      memlimit: number;
                    };
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf: {
                      alg: 'argon2id13';
                      opslimit: number;
                      memlimit: number;
                    };
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf: {
                      alg: 'argon2id13';
                      opslimit: number;
                      memlimit: number;
                    };
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf: {
                      alg: 'argon2id13';
                      opslimit: number;
                      memlimit: number;
                    };
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              }
            | {
                input: {
                  json: {
                    current: string;
                    oldCurrent?: string | undefined;
                    password: string;
                    kdf: {
                      alg: 'argon2id13';
                      opslimit: number;
                      memlimit: number;
                    };
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              };
        };
      } & {
        '/auth/email/change': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                    current: string;
                    oldCurrent?: string | undefined;
                    code?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    email: string;
                    current: string;
                    oldCurrent?: string | undefined;
                    code?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    email: string;
                    current: string;
                    oldCurrent?: string | undefined;
                    code?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    email: string;
                    current: string;
                    oldCurrent?: string | undefined;
                    code?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              }
            | {
                input: {
                  json: {
                    email: string;
                    current: string;
                    oldCurrent?: string | undefined;
                    code?: string | undefined;
                    password: string;
                    kdf?:
                      | {
                          alg: 'argon2id13';
                          opslimit: number;
                          memlimit: number;
                        }
                      | undefined;
                    keys?:
                      | {
                          blob: {
                            v: 2;
                            passphrase:
                              | {
                                  kdf: {
                                    alg: 'argon2id13';
                                    opslimit: number;
                                    memlimit: number;
                                  };
                                  salt: string;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                }
                              | {
                                  login: true;
                                  kdf?:
                                    | {
                                        alg: 'argon2id13';
                                        opslimit: number;
                                        memlimit: number;
                                      }
                                    | undefined;
                                  nonce: string;
                                  ciphertext: string;
                                  labels?: 2 | undefined;
                                };
                            recovery: {
                              nonce: string;
                              ciphertext: string;
                              labels?: 2 | undefined;
                            };
                          };
                          rev: number;
                        }
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: 'email_taken' | 'keys_changed';
                };
                outputFormat: 'json';
                status: 409;
              };
        };
      } & {
        '/auth/password/verify': {
          $post:
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: string | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    password: string;
                    oldPassword?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              };
        };
      } & {
        '/auth/invitation': {
          $post:
            | {
                input: {
                  json: {
                    token: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    token: string;
                  };
                };
                output: {
                  from: string | null;
                  email: string;
                };
                outputFormat: 'json';
                status: 200;
              }
            | {
                input: {
                  json: {
                    token: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/auth/invitation/handle': {
          $post:
            | {
                input: {
                  json: {
                    token: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    token: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    token: string;
                  };
                };
                output: {
                  handle: string;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/auth/invitation/claim': {
          $post:
            | {
                input: {
                  json: {
                    handle: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    handle: string;
                  };
                };
                output: {
                  token: string;
                };
                outputFormat: 'json';
                status: 200;
              }
            | {
                input: {
                  json: {
                    handle: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/auth/email/confirm': {
          $post:
            | {
                input: {
                  json: {
                    code: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    code: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      } & {
        '/auth/app-done': {
          $get: {
            input: {};
            output: {};
            outputFormat: string;
            status: StatusCode;
          };
        };
      } & {
        '/auth/app-callback': {
          $get: {
            input: {};
            output: {};
            outputFormat: string;
            status: StatusCode;
          };
        };
      } & {
        '/auth/app-native': {
          $get: {
            input: {};
            output: {};
            outputFormat: string;
            status: StatusCode;
          };
        };
      } & {
        '/auth/app-handoff': {
          $post:
            | {
                input: {
                  json: {
                    challenge: string;
                    state: string;
                    to?: 'desktop' | 'extension' | undefined;
                    port?: number | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    challenge: string;
                    state: string;
                    to?: 'desktop' | 'extension' | undefined;
                    port?: number | undefined;
                  };
                };
                output: {
                  link: string;
                  redirect: string;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/auth/app-token': {
          $post:
            | {
                input: {
                  json: {
                    code: string;
                    verifier: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    code: string;
                    verifier: string;
                  };
                };
                output: {
                  token: string;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/auth/logout': {
          $post: {
            input: {};
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/identity': {
          $put:
            | {
                input: {
                  json: {
                    publicKey: string;
                    kemPublicKey: string;
                    protocol?: number | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    publicKey: string;
                    kemPublicKey: string;
                    protocol?: number | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 426;
              };
        };
      } & {
        '/users': {
          $get:
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  id: string;
                  email: string | null;
                  publicKey: string;
                  kemPublicKey?: string | null | undefined;
                  agentOf?: string | null | undefined;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/spaces/:id/members': {
          $get:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  members: {
                    id: string;
                    email: string | null;
                    publicKey: string;
                    kemPublicKey?: string | null | undefined;
                    agentOf?: string | null | undefined;
                    role: SpaceRole;
                    direct?: boolean | undefined;
                    groups?: string[] | undefined;
                  }[];
                  groups?: string[] | undefined;
                  invited: {
                    id: string;
                    email: string | null;
                    publicKey: string;
                    kemPublicKey?: string | null | undefined;
                    agentOf?: string | null | undefined;
                    invitedBy?: string | undefined;
                    role?: 'viewer' | undefined;
                    groups?: string[] | undefined;
                    bundled?: boolean | undefined;
                  }[];
                  pending?:
                    | {
                        id: string;
                        email: string;
                        via: 'email' | 'admin';
                        invitedBy: string;
                        expiresAt: string;
                        user?:
                          | {
                              id: string;
                              email: string | null;
                              publicKey: string;
                              kemPublicKey?: string | null | undefined;
                              agentOf?: string | null | undefined;
                            }
                          | undefined;
                      }[]
                    | undefined;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/spaces/:id/shares': {
          $post:
            | {
                input: {
                  json: {
                    to: string;
                    kind: 'key' | 'profile' | 'invite';
                    sealed: string;
                    group?: string | undefined;
                    role?: 'editor' | 'viewer' | undefined;
                    version?: number | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    to: string;
                    kind: 'key' | 'profile' | 'invite';
                    sealed: string;
                    group?: string | undefined;
                    role?: 'editor' | 'viewer' | undefined;
                    version?: number | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    to: string;
                    kind: 'key' | 'profile' | 'invite';
                    sealed: string;
                    group?: string | undefined;
                    role?: 'editor' | 'viewer' | undefined;
                    version?: number | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  json: {
                    to: string;
                    kind: 'key' | 'profile' | 'invite';
                    sealed: string;
                    group?: string | undefined;
                    role?: 'editor' | 'viewer' | undefined;
                    version?: number | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              };
        };
      } & {
        '/spaces/:id/pending': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                    role?: 'editor' | 'viewer' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                    role?: 'editor' | 'viewer' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429 | 409 | 403;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                    role?: 'editor' | 'viewer' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  via: 'email' | 'admin';
                  role?: 'viewer' | undefined;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/groups/:id/pending': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  via: 'email' | 'admin';
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              }
            | {
                input: {
                  json: {
                    email: string;
                    locale?: 'en' | 'de' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429 | 409 | 403;
              };
        };
      } & {
        '/groups/:id/pending/:pending': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                    pending: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                    pending: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/spaces/:id/pending/:pending': {
          $put:
            | {
                input: {
                  json: {
                    role: 'editor' | 'viewer';
                  };
                } & {
                  param: {
                    id: string;
                    pending: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    role: 'editor' | 'viewer';
                  };
                } & {
                  param: {
                    id: string;
                    pending: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404 | 403;
              };
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                    pending: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                    pending: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/spaces/:id/members/:user': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                    user: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                    user: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/spaces/:id/members/:user': {
          $put:
            | {
                input: {
                  json: {
                    role: 'editor' | 'viewer';
                  };
                } & {
                  param: {
                    id: string;
                    user: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    role: 'editor' | 'viewer';
                  };
                } & {
                  param: {
                    id: string;
                    user: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/spaces/:id/owner': {
          $get:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  query: {
                    to: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  query: {
                    to: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 413;
              };
          $post:
            | {
                input: {
                  json: {
                    protocol?: number | undefined;
                    to: string;
                    version?: number | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    protocol?: number | undefined;
                    to: string;
                    version?: number | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    protocol?: number | undefined;
                    to: string;
                    version?: number | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 426;
              };
        };
      } & {
        '/spaces/:id/rekey': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  query: {
                    seen: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  query: {
                    seen: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  query: {
                    seen: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/shares': {
          $get: {
            input: {};
            output: {
              shares: {
                id: string;
                spaceId: string;
                kind: 'invite' | 'key' | 'profile';
                from: {
                  id: string;
                  email: string | null;
                  publicKey: string;
                  kemPublicKey?: string | null | undefined;
                  agentOf?: string | null | undefined;
                };
                sealed: string;
                role?: 'viewer' | undefined;
              }[];
              requests?:
                | {
                    id: string;
                    spaceId: string;
                    from: {
                      id: string;
                      email: string | null;
                      publicKey: string;
                      kemPublicKey?: string | null | undefined;
                      agentOf?: string | null | undefined;
                    };
                    expiresAt: string;
                    accepted?: true | undefined;
                  }[]
                | undefined;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/shares/requests/:id/:answer': {
          $post:
            | {
                input: {
                  param: {
                    id: string;
                    answer: 'accept' | 'decline';
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                    answer: 'accept' | 'decline';
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/shares/:id/accept': {
          $post:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              };
        };
      } & {
        '/shares/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/groups': {
          $get: {
            input: {};
            output: {
              groups: {
                id: string;
                owner: string;
                sealed: string;
                sealedBy: {
                  id: string;
                  email: string | null;
                  publicKey: string;
                  kemPublicKey?: string | null | undefined;
                  agentOf?: string | null | undefined;
                } | null;
                members: {
                  id: string;
                  email: string | null;
                  publicKey: string;
                  kemPublicKey?: string | null | undefined;
                  agentOf?: string | null | undefined;
                }[];
                invited: {
                  id: string;
                  email: string | null;
                  publicKey: string;
                  kemPublicKey?: string | null | undefined;
                  agentOf?: string | null | undefined;
                  inviteId: string;
                }[];
                spaces: {
                  id: string;
                  addedBy: string | null;
                  missing: string[];
                }[];
                pending?:
                  | {
                      id: string;
                      email: string;
                      via: 'email' | 'admin';
                      invitedBy: string;
                      expiresAt: string;
                      user?:
                        | {
                            id: string;
                            email: string | null;
                            publicKey: string;
                            kemPublicKey?: string | null | undefined;
                            agentOf?: string | null | undefined;
                          }
                        | undefined;
                    }[]
                  | undefined;
              }[];
              invites: {
                id: string;
                groupId: string;
                from: {
                  id: string;
                  email: string | null;
                  publicKey: string;
                  kemPublicKey?: string | null | undefined;
                  agentOf?: string | null | undefined;
                };
                sealed: string;
                shares: {
                  id: string;
                  spaceId: string;
                  kind: 'invite' | 'key' | 'profile';
                  from: {
                    id: string;
                    email: string | null;
                    publicKey: string;
                    kemPublicKey?: string | null | undefined;
                    agentOf?: string | null | undefined;
                  };
                  sealed: string;
                  role?: 'viewer' | undefined;
                }[];
              }[];
              requests?:
                | {
                    groupId: string;
                    from: {
                      id: string;
                      email: string | null;
                      publicKey: string;
                      kemPublicKey?: string | null | undefined;
                      agentOf?: string | null | undefined;
                    };
                    expiresAt: string;
                    id: string;
                    accepted?: true | undefined;
                  }[]
                | undefined;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/groups': {
          $post: {
            input: {
              json: {
                id: string;
                sealed: string;
              };
            };
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      } & {
        '/groups/:id/names': {
          $put:
            | {
                input: {
                  json: {
                    names: {
                      user: string;
                      sealed: string;
                    }[];
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    names: {
                      user: string;
                      sealed: string;
                    }[];
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/groups/:id/invites': {
          $post:
            | {
                input: {
                  json: {
                    to: string;
                    sealed: string;
                    shares: {
                      spaceId: string;
                      sealed: string;
                    }[];
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    to: string;
                    sealed: string;
                    shares: {
                      spaceId: string;
                      sealed: string;
                    }[];
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    to: string;
                    sealed: string;
                    shares: {
                      spaceId: string;
                      sealed: string;
                    }[];
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  json: {
                    to: string;
                    sealed: string;
                    shares: {
                      spaceId: string;
                      sealed: string;
                    }[];
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              };
        };
      } & {
        '/groups/invites/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/groups/invites/:id/accept': {
          $post:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/groups/:id/members/:user': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                    user: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                    user: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/groups/:id/owner': {
          $post:
            | {
                input: {
                  json: {
                    to: string;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    to: string;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/groups/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/spaces/:id/groups': {
          $post:
            | {
                input: {
                  json: {
                    group: string;
                    role?: 'editor' | 'viewer' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  role: 'editor' | 'viewer';
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              }
            | {
                input: {
                  json: {
                    group: string;
                    role?: 'editor' | 'viewer' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    group: string;
                    role?: 'editor' | 'viewer' | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/spaces/:id/groups/:group': {
          $put:
            | {
                input: {
                  json: {
                    role: 'editor' | 'viewer';
                  };
                } & {
                  param: {
                    id: string;
                    group: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    role: 'editor' | 'viewer';
                  };
                } & {
                  param: {
                    id: string;
                    group: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404 | 403;
              };
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                    group: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                    group: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/me': {
          $get: {
            input: {
              query: {
                locale?: string | undefined;
              };
            };
            output: {
              id: string;
              email: string | null;
              hasPassword: boolean;
              emailVerified?: boolean | undefined;
              reminderEmails?:
                | {
                    available: boolean;
                    on: boolean;
                  }
                | undefined;
              files?:
                | {
                    maxFileBytes: number;
                    quotaBytes: number;
                    usedBytes: number;
                  }
                | null
                | undefined;
              telemetry?:
                | {
                    available: boolean;
                    on: boolean;
                  }
                | undefined;
              usageStats?: boolean | undefined;
              agentOf?: string | null | undefined;
              admin?: boolean | undefined;
              apiKey?: string | null | undefined;
              publicKey?: string | null | undefined;
              plan?:
                | {
                    plan: 'month' | 'year' | 'free';
                    status: 'active' | 'past_due' | 'paused';
                    until: string | null;
                    syncs: boolean;
                    given: boolean;
                    ends?: boolean | undefined;
                    store?: 'web' | 'google_play' | undefined;
                    trial?: boolean | undefined;
                    deletes?: string | undefined;
                    trialUntil?: string | undefined;
                    admin?: boolean | undefined;
                  }
                | null
                | undefined;
              billingAccount?: string | undefined;
              trialOpen?: boolean | undefined;
              feedback?:
                | {
                    new: number;
                  }
                | undefined;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/profile/space': {
          $post: {
            input: {};
            output: {
              id: string;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/me/delete': {
          $post:
            | {
                input: {
                  json: {
                    password?: string | undefined;
                    oldPassword?: string | undefined;
                    lists?:
                      | {
                          list: string;
                          to: string | null;
                        }[]
                      | undefined;
                  };
                };
                output: {
                  handedOver: {
                    [x: string]: string;
                  };
                  deletedLists: string[];
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              }
            | {
                input: {
                  json: {
                    password?: string | undefined;
                    oldPassword?: string | undefined;
                    lists?:
                      | {
                          list: string;
                          to: string | null;
                        }[]
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              }
            | {
                input: {
                  json: {
                    password?: string | undefined;
                    oldPassword?: string | undefined;
                    lists?:
                      | {
                          list: string;
                          to: string | null;
                        }[]
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    password?: string | undefined;
                    oldPassword?: string | undefined;
                    lists?:
                      | {
                          list: string;
                          to: string | null;
                        }[]
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  json: {
                    password?: string | undefined;
                    oldPassword?: string | undefined;
                    lists?:
                      | {
                          list: string;
                          to: string | null;
                        }[]
                      | undefined;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    password?: string | undefined;
                    oldPassword?: string | undefined;
                    lists?:
                      | {
                          list: string;
                          to: string | null;
                        }[]
                      | undefined;
                  };
                };
                output: {
                  error: 'last_admin' | 'shared_lists' | 'billing_unreachable';
                };
                outputFormat: 'json';
                status: 409;
              };
        };
      } & {
        '/me/reminder-emails': {
          $put:
            | {
                input: {
                  json: {
                    on: boolean;
                    locale: 'en' | 'de';
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    on: boolean;
                    locale: 'en' | 'de';
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      } & {
        '/me/telemetry': {
          $put: {
            input: {
              json: {
                on: boolean;
              };
            };
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/keys': {
          $get:
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  blob: {
                    v: 2;
                    passphrase:
                      | {
                          kdf: {
                            alg: 'argon2id13';
                            opslimit: number;
                            memlimit: number;
                          };
                          salt: string;
                          nonce: string;
                          ciphertext: string;
                          labels?: 2 | undefined;
                        }
                      | {
                          login: true;
                          kdf?:
                            | {
                                alg: 'argon2id13';
                                opslimit: number;
                                memlimit: number;
                              }
                            | undefined;
                          nonce: string;
                          ciphertext: string;
                          labels?: 2 | undefined;
                        };
                    recovery: {
                      nonce: string;
                      ciphertext: string;
                      labels?: 2 | undefined;
                    };
                  };
                  rev: number;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/keys': {
          $put:
            | {
                input: {
                  json: {
                    blob: {
                      v: 2;
                      passphrase:
                        | {
                            kdf: {
                              alg: 'argon2id13';
                              opslimit: number;
                              memlimit: number;
                            };
                            salt: string;
                            nonce: string;
                            ciphertext: string;
                            labels?: 2 | undefined;
                          }
                        | {
                            login: true;
                            kdf?:
                              | {
                                  alg: 'argon2id13';
                                  opslimit: number;
                                  memlimit: number;
                                }
                              | undefined;
                            nonce: string;
                            ciphertext: string;
                            labels?: 2 | undefined;
                          };
                      recovery: {
                        nonce: string;
                        ciphertext: string;
                        labels?: 2 | undefined;
                      };
                    };
                    rev: number;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  json: {
                    blob: {
                      v: 2;
                      passphrase:
                        | {
                            kdf: {
                              alg: 'argon2id13';
                              opslimit: number;
                              memlimit: number;
                            };
                            salt: string;
                            nonce: string;
                            ciphertext: string;
                            labels?: 2 | undefined;
                          }
                        | {
                            login: true;
                            kdf?:
                              | {
                                  alg: 'argon2id13';
                                  opslimit: number;
                                  memlimit: number;
                                }
                              | undefined;
                            nonce: string;
                            ciphertext: string;
                            labels?: 2 | undefined;
                          };
                      recovery: {
                        nonce: string;
                        ciphertext: string;
                        labels?: 2 | undefined;
                      };
                    };
                    rev: number;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    blob: {
                      v: 2;
                      passphrase:
                        | {
                            kdf: {
                              alg: 'argon2id13';
                              opslimit: number;
                              memlimit: number;
                            };
                            salt: string;
                            nonce: string;
                            ciphertext: string;
                            labels?: 2 | undefined;
                          }
                        | {
                            login: true;
                            kdf?:
                              | {
                                  alg: 'argon2id13';
                                  opslimit: number;
                                  memlimit: number;
                                }
                              | undefined;
                            nonce: string;
                            ciphertext: string;
                            labels?: 2 | undefined;
                          };
                      recovery: {
                        nonce: string;
                        ciphertext: string;
                        labels?: 2 | undefined;
                      };
                    };
                    rev: number;
                  };
                };
                output: {
                  rev: number;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/session/key': {
          $get:
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  key: string;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/session/key': {
          $put: {
            input: {
              json: {
                key: string;
              };
            };
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      } & {
        '/session/recent': {
          $get: {
            input: {};
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      } & {
        '/sessions': {
          $get: {
            input: {};
            output: {
              id: string;
              createdAt: string;
              lastSeenAt: string;
              userAgent: string | null;
              current: boolean;
              apiKeyId?: string | null | undefined;
            }[];
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/sessions': {
          $delete: {
            input: {};
            output: {
              ended: number;
            };
            outputFormat: 'json';
            status: 200;
          };
        };
      } & {
        '/sessions/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/assetlinks.json': {
          $get: {
            input: {};
            output: {
              relation: string[];
              target: {
                namespace: string;
                package_name: string;
                sha256_cert_fingerprints: string[];
              };
            }[];
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/passkeys': {
          $get: {
            input: {};
            output: {
              id: string;
              aaguid: string | null;
              backedUp: boolean;
              transports: string[];
              createdAt: string;
              lastUsedAt: string | null;
              key: {
                nonce: string;
                ciphertext: string;
                labels?: 2 | undefined;
              } | null;
            }[];
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/passkeys/options': {
          $post: {
            input: {};
            output: {
              flow: string;
              options: {
                rp: {
                  id?: string | undefined;
                  name: string;
                };
                user: {
                  id: string;
                  name: string;
                  displayName: string;
                };
                challenge: string;
                pubKeyCredParams: {
                  alg: number;
                  type: string;
                }[];
                timeout?: number | undefined;
                excludeCredentials?:
                  | {
                      id: string;
                      transports?: string[] | undefined;
                      type: string;
                    }[]
                  | undefined;
                authenticatorSelection?:
                  | {
                      authenticatorAttachment?: string | undefined;
                      requireResidentKey?: boolean | undefined;
                      residentKey?: string | undefined;
                      userVerification?: string | undefined;
                    }
                  | undefined;
                hints?: string[] | undefined;
                attestation?: string | undefined;
                attestationFormats?: string[] | undefined;
                extensions?:
                  | {
                      appid?: string | undefined;
                      credProps?: boolean | undefined;
                      hmacCreateSecret?: boolean | undefined;
                      minPinLength?: boolean | undefined;
                      prf?:
                        | {
                            eval?:
                              | {
                                  first:
                                    | {
                                        readonly byteLength: number;
                                        slice: never;
                                      }
                                    | {
                                        readonly buffer:
                                          | {
                                              readonly byteLength: number;
                                              slice: never;
                                            }
                                          | {
                                              readonly byteLength: number;
                                              slice: never;
                                            };
                                        readonly byteLength: number;
                                        readonly byteOffset: number;
                                      };
                                  second?:
                                    | {
                                        readonly byteLength: number;
                                        slice: never;
                                      }
                                    | {
                                        readonly buffer:
                                          | {
                                              readonly byteLength: number;
                                              slice: never;
                                            }
                                          | {
                                              readonly byteLength: number;
                                              slice: never;
                                            };
                                        readonly byteLength: number;
                                        readonly byteOffset: number;
                                      }
                                    | undefined;
                                }
                              | undefined;
                            evalByCredential?:
                              | {
                                  [x: string]: {
                                    first:
                                      | {
                                          readonly byteLength: number;
                                          slice: never;
                                        }
                                      | {
                                          readonly buffer:
                                            | {
                                                readonly byteLength: number;
                                                slice: never;
                                              }
                                            | {
                                                readonly byteLength: number;
                                                slice: never;
                                              };
                                          readonly byteLength: number;
                                          readonly byteOffset: number;
                                        };
                                    second?:
                                      | {
                                          readonly byteLength: number;
                                          slice: never;
                                        }
                                      | {
                                          readonly buffer:
                                            | {
                                                readonly byteLength: number;
                                                slice: never;
                                              }
                                            | {
                                                readonly byteLength: number;
                                                slice: never;
                                              };
                                          readonly byteLength: number;
                                          readonly byteOffset: number;
                                        }
                                      | undefined;
                                  };
                                }
                              | undefined;
                          }
                        | undefined;
                    }
                  | undefined;
              };
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/passkeys': {
          $post:
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                    key?:
                      | {
                          nonce: string;
                          ciphertext: string;
                          labels?: 2 | undefined;
                        }
                      | null
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                    key?:
                      | {
                          nonce: string;
                          ciphertext: string;
                          labels?: 2 | undefined;
                        }
                      | null
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                    key?:
                      | {
                          nonce: string;
                          ciphertext: string;
                          labels?: 2 | undefined;
                        }
                      | null
                      | undefined;
                  };
                };
                output: {
                  id: string;
                  aaguid: string | null;
                  backedUp: boolean;
                  transports: string[];
                  createdAt: string;
                  lastUsedAt: string | null;
                  key: {
                    nonce: string;
                    ciphertext: string;
                    labels?: 2 | undefined;
                  } | null;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/passkeys/:id/key': {
          $put:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    key: {
                      nonce: string;
                      ciphertext: string;
                      labels?: 2 | undefined;
                    };
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    key: {
                      nonce: string;
                      ciphertext: string;
                      labels?: 2 | undefined;
                    };
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/passkeys/:id/used': {
          $post:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/passkeys/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/session/reauth/passkey/options': {
          $post:
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {};
                output: {
                  flow: string;
                  options: {
                    challenge: string;
                    timeout?: number | undefined;
                    rpId?: string | undefined;
                    allowCredentials?:
                      | {
                          id: string;
                          transports?: string[] | undefined;
                          type: string;
                        }[]
                      | undefined;
                    userVerification?: string | undefined;
                    hints?: string[] | undefined;
                    extensions?:
                      | {
                          appid?: string | undefined;
                          credProps?: boolean | undefined;
                          hmacCreateSecret?: boolean | undefined;
                          minPinLength?: boolean | undefined;
                          prf?:
                            | {
                                eval?:
                                  | {
                                      first:
                                        | {
                                            readonly byteLength: number;
                                            slice: never;
                                          }
                                        | {
                                            readonly buffer:
                                              | {
                                                  readonly byteLength: number;
                                                  slice: never;
                                                }
                                              | {
                                                  readonly byteLength: number;
                                                  slice: never;
                                                };
                                            readonly byteLength: number;
                                            readonly byteOffset: number;
                                          };
                                      second?:
                                        | {
                                            readonly byteLength: number;
                                            slice: never;
                                          }
                                        | {
                                            readonly buffer:
                                              | {
                                                  readonly byteLength: number;
                                                  slice: never;
                                                }
                                              | {
                                                  readonly byteLength: number;
                                                  slice: never;
                                                };
                                            readonly byteLength: number;
                                            readonly byteOffset: number;
                                          }
                                        | undefined;
                                    }
                                  | undefined;
                                evalByCredential?:
                                  | {
                                      [x: string]: {
                                        first:
                                          | {
                                              readonly byteLength: number;
                                              slice: never;
                                            }
                                          | {
                                              readonly buffer:
                                                | {
                                                    readonly byteLength: number;
                                                    slice: never;
                                                  }
                                                | {
                                                    readonly byteLength: number;
                                                    slice: never;
                                                  };
                                              readonly byteLength: number;
                                              readonly byteOffset: number;
                                            };
                                        second?:
                                          | {
                                              readonly byteLength: number;
                                              slice: never;
                                            }
                                          | {
                                              readonly buffer:
                                                | {
                                                    readonly byteLength: number;
                                                    slice: never;
                                                  }
                                                | {
                                                    readonly byteLength: number;
                                                    slice: never;
                                                  };
                                              readonly byteLength: number;
                                              readonly byteOffset: number;
                                            }
                                          | undefined;
                                      };
                                    }
                                  | undefined;
                              }
                            | undefined;
                        }
                      | undefined;
                  };
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/session/reauth/passkey': {
          $post:
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              };
        };
      } & {
        '/auth/passkey/options': {
          $post:
            | {
                input: {};
                output: {
                  flow: string;
                  options: {
                    challenge: string;
                    timeout?: number | undefined;
                    rpId?: string | undefined;
                    allowCredentials?:
                      | {
                          id: string;
                          transports?: string[] | undefined;
                          type: string;
                        }[]
                      | undefined;
                    userVerification?: string | undefined;
                    hints?: string[] | undefined;
                    extensions?:
                      | {
                          appid?: string | undefined;
                          credProps?: boolean | undefined;
                          hmacCreateSecret?: boolean | undefined;
                          minPinLength?: boolean | undefined;
                          prf?:
                            | {
                                eval?:
                                  | {
                                      first:
                                        | {
                                            readonly byteLength: number;
                                            slice: never;
                                          }
                                        | {
                                            readonly buffer:
                                              | {
                                                  readonly byteLength: number;
                                                  slice: never;
                                                }
                                              | {
                                                  readonly byteLength: number;
                                                  slice: never;
                                                };
                                            readonly byteLength: number;
                                            readonly byteOffset: number;
                                          };
                                      second?:
                                        | {
                                            readonly byteLength: number;
                                            slice: never;
                                          }
                                        | {
                                            readonly buffer:
                                              | {
                                                  readonly byteLength: number;
                                                  slice: never;
                                                }
                                              | {
                                                  readonly byteLength: number;
                                                  slice: never;
                                                };
                                            readonly byteLength: number;
                                            readonly byteOffset: number;
                                          }
                                        | undefined;
                                    }
                                  | undefined;
                                evalByCredential?:
                                  | {
                                      [x: string]: {
                                        first:
                                          | {
                                              readonly byteLength: number;
                                              slice: never;
                                            }
                                          | {
                                              readonly buffer:
                                                | {
                                                    readonly byteLength: number;
                                                    slice: never;
                                                  }
                                                | {
                                                    readonly byteLength: number;
                                                    slice: never;
                                                  };
                                              readonly byteLength: number;
                                              readonly byteOffset: number;
                                            };
                                        second?:
                                          | {
                                              readonly byteLength: number;
                                              slice: never;
                                            }
                                          | {
                                              readonly buffer:
                                                | {
                                                    readonly byteLength: number;
                                                    slice: never;
                                                  }
                                                | {
                                                    readonly byteLength: number;
                                                    slice: never;
                                                  };
                                              readonly byteLength: number;
                                              readonly byteOffset: number;
                                            }
                                          | undefined;
                                      };
                                    }
                                  | undefined;
                              }
                            | undefined;
                        }
                      | undefined;
                  };
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              };
        };
      } & {
        '/auth/passkey': {
          $post:
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                    app?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              }
            | {
                input: {
                  json: {
                    flow: string;
                    credential: {
                      id: string;
                      rawId: string;
                      type: 'public-key';
                      response: {
                        clientDataJSON: string;
                      } & {
                        [key: string]: unknown;
                      };
                      clientExtensionResults: {} & {
                        [key: string]: unknown;
                      };
                    } & {
                      [key: string]: unknown;
                    };
                    app?: boolean | undefined;
                  };
                };
                output: {
                  token?: string | undefined;
                  passkey: {
                    id: string;
                    aaguid: string | null;
                    backedUp: boolean;
                    transports: string[];
                    createdAt: string;
                    lastUsedAt: string | null;
                    key: {
                      nonce: string;
                      ciphertext: string;
                      labels?: 2 | undefined;
                    } | null;
                  };
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/links': {
          $post:
            | {
                input: {
                  json: {
                    publicKey: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    publicKey: string;
                  };
                };
                output: {
                  id: string;
                  expiresIn: number;
                };
                outputFormat: 'json';
                status: 201;
              };
        };
      } & {
        '/links/:id/key': {
          $get:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  publicKey: string;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/links/:id': {
          $get:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output:
                  | {
                      sealed: null;
                    }
                  | {
                      sealed: string;
                      identity: string | null;
                    };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/links/:id': {
          $put:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    sealed: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    sealed: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    sealed: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              };
        };
      } & {
        '/links/:id': {
          $delete: {
            input: {
              param: {
                id: string;
              };
            };
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/agents': {
          $get: {
            input: {};
            output: {
              agents: {
                id: string;
                publicKey: string;
                createdAt: string;
                sessions: {
                  id: string;
                  createdAt: string;
                  lastSeenAt: string;
                  userAgent: string | null;
                }[];
                pairingExpiresAt: string | null;
                feedbackDrafts?: boolean | undefined;
              }[];
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/agents': {
          $post: {
            input: {
              json: {
                publicKey: string;
                kemPublicKey: string;
              };
            };
            output: {
              id: string;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/agents/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/agents/:id/sessions': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/agents/:id/sessions/:session': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                    session: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                    session: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                    session: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/agents/:id/feedback': {
          $put:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    on: boolean;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    on: boolean;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    on: boolean;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    on: boolean;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/agents/:id/pairing': {
          $post:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    auth: string;
                    sealed: {
                      nonce: string;
                      ciphertext: string;
                    };
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    auth: string;
                    sealed: {
                      nonce: string;
                      ciphertext: string;
                    };
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    auth: string;
                    sealed: {
                      nonce: string;
                      ciphertext: string;
                    };
                  };
                };
                output: {
                  expiresAt: string;
                };
                outputFormat: 'json';
                status: 201;
              };
        };
      } & {
        '/agents/:id/pairing': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/agents/:id/keys': {
          $get:
            | {
                input: { param: { id: string } };
                output: {
                  keys: {
                    id: string;
                    name: { nonce: string; ciphertext: string };
                    createdAt: string;
                    lastUsedAt: string | null;
                  }[];
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              }
            | {
                input: { param: { id: string } };
                output: { error: 'not_found' };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/agents/:id/keys': {
          $post:
            | {
                input: {
                  param: { id: string };
                  json: {
                    id: string;
                    auth: string;
                    sealed: { nonce: string; ciphertext: string };
                    name: { nonce: string; ciphertext: string };
                  };
                };
                output: { error: string };
                outputFormat: 'json';
                status: 404 | 409;
              }
            | {
                input: {
                  param: { id: string };
                  json: {
                    id: string;
                    auth: string;
                    sealed: { nonce: string; ciphertext: string };
                    name: { nonce: string; ciphertext: string };
                  };
                };
                output: { id: string };
                outputFormat: 'json';
                status: 201;
              };
        };
      } & {
        '/agents/:id/keys/:key': {
          $delete:
            | {
                input: { param: { id: string; key: string } };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: { param: { id: string; key: string } };
                output: { error: 'not_found' };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/auth/agent': {
          $post:
            | {
                input: {
                  json: {
                    auth: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    auth: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    auth: string;
                  };
                };
                output: {
                  token: string;
                  userId: string;
                  sealed: {
                    nonce: string;
                    ciphertext: string;
                  };
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/api-keys': {
          $get: {
            input: {};
            output: {
              keys: {
                id: string;
                name: {
                  nonce: string;
                  ciphertext: string;
                };
                createdAt: string;
                lastUsedAt: string | null;
              }[];
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/api-keys': {
          $post:
            | {
                input: {
                  json: {
                    id: string;
                    auth: string;
                    sealed: {
                      nonce: string;
                      ciphertext: string;
                    };
                    name: {
                      nonce: string;
                      ciphertext: string;
                    };
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    id: string;
                    auth: string;
                    sealed: {
                      nonce: string;
                      ciphertext: string;
                    };
                    name: {
                      nonce: string;
                      ciphertext: string;
                    };
                  };
                };
                output: {
                  id: string;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/api-keys/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/auth/key': {
          $post:
            | {
                input: {
                  json: {
                    auth: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    auth: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    auth: string;
                  };
                };
                output: {
                  token: string;
                  userId: string;
                  keyId: string;
                  sealed: {
                    nonce: string;
                    ciphertext: string;
                  };
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/admin/invitations': {
          $get: {
            input: {};
            output: {
              id: string;
              email: string;
              createdAt: string;
              expiresAt: string;
              usedAt: string | null;
              usedBy: string | null;
              freePlan?: boolean | undefined;
            }[];
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/admin/invitations': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                    name?: string | undefined;
                    locale?: 'en' | 'de' | undefined;
                    freePlan?: boolean | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    email: string;
                    name?: string | undefined;
                    locale?: 'en' | 'de' | undefined;
                    freePlan?: boolean | undefined;
                  };
                };
                output: {
                  id: string;
                  link: string;
                  emailed: boolean;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/admin/invitations/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/admin/join-requests': {
          $get: {
            input: {};
            output: {
              email: string;
              requestedBy: string[];
              createdAt: string;
              invitedAt: string | null;
            }[];
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/admin/join-requests/dismiss': {
          $post:
            | {
                input: {
                  json: {
                    email: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    email: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/admin/users': {
          $get: {
            input: {};
            output: {
              id: string;
              email: string | null;
              admin: boolean;
              blocked: boolean;
              signIn: string[];
              createdAt: string;
              lastActiveAt: string | null;
              dataBytes: number;
              fileBytes: number;
              devices: number;
              agents: number;
              plan?:
                | {
                    plan: 'month' | 'year' | 'free';
                    status: 'active' | 'past_due' | 'paused';
                    until: string | null;
                    syncs: boolean;
                    given: boolean;
                    ends?: boolean | undefined;
                    store?: 'web' | 'google_play' | undefined;
                    trial?: boolean | undefined;
                    deletes?: string | undefined;
                    trialUntil?: string | undefined;
                    admin?: boolean | undefined;
                  }
                | null
                | undefined;
            }[];
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/admin/users/:id': {
          $put:
            | {
                input: {
                  json: {
                    admin?: boolean | undefined;
                    blocked?: boolean | undefined;
                    freePlan?:
                      | false
                      | {
                          until: string | null;
                        }
                      | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    admin?: boolean | undefined;
                    blocked?: boolean | undefined;
                    freePlan?:
                      | false
                      | {
                          until: string | null;
                        }
                      | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    admin?: boolean | undefined;
                    blocked?: boolean | undefined;
                    freePlan?:
                      | false
                      | {
                          until: string | null;
                        }
                      | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  json: {
                    admin?: boolean | undefined;
                    blocked?: boolean | undefined;
                    freePlan?:
                      | false
                      | {
                          until: string | null;
                        }
                      | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'blocked' | 'last_admin' | 'self';
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    admin?: boolean | undefined;
                    blocked?: boolean | undefined;
                    freePlan?:
                      | false
                      | {
                          until: string | null;
                        }
                      | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/admin/users/:id': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  handedOver: {
                    [x: string]: string;
                  };
                  deletedLists: string[];
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/billing/checkout': {
          $post:
            | {
                input: {
                  json: {
                    price: 'year' | 'month';
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    price: 'year' | 'month';
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    price: 'year' | 'month';
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    price: 'year' | 'month';
                  };
                };
                output: {
                  url: string;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/billing/verify': {
          $post:
            | {
                input: {
                  json: {
                    provider: 'google_play';
                    token: string;
                    product: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    provider: 'google_play';
                    token: string;
                    product: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    provider: 'google_play';
                    token: string;
                    product: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    provider: 'google_play';
                    token: string;
                    product: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 403;
              }
            | {
                input: {
                  json: {
                    provider: 'google_play';
                    token: string;
                    product: string;
                  };
                };
                output: {
                  plan: {
                    plan: 'month' | 'year' | 'free';
                    status: 'active' | 'past_due' | 'paused';
                    until: string | null;
                    syncs: boolean;
                    given: boolean;
                    ends?: boolean | undefined;
                    store?: 'web' | 'google_play' | undefined;
                    trial?: boolean | undefined;
                    deletes?: string | undefined;
                    trialUntil?: string | undefined;
                    admin?: boolean | undefined;
                  } | null;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/billing/creem': {
          $post:
            | {
                input: {};
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 500;
              };
        };
      } & {
        '/billing/google': {
          $post:
            | {
                input: {};
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 401;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 500;
              };
        };
      } & {
        '/billing/trial': {
          $post:
            | {
                input: {
                  json: {
                    platform?: 'web' | 'android' | 'ios' | 'desktop' | 'extension' | undefined;
                    entry?:
                      | 'menu'
                      | 'settings'
                      | 'start'
                      | 'extension'
                      | 'get-started'
                      | 'share'
                      | 'calendars'
                      | 'agents'
                      | 'restore'
                      | 'site'
                      | 'offer'
                      | 'banner'
                      | 'signup'
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    platform?: 'web' | 'android' | 'ios' | 'desktop' | 'extension' | undefined;
                    entry?:
                      | 'menu'
                      | 'settings'
                      | 'start'
                      | 'extension'
                      | 'get-started'
                      | 'share'
                      | 'calendars'
                      | 'agents'
                      | 'restore'
                      | 'site'
                      | 'offer'
                      | 'banner'
                      | 'signup'
                      | undefined;
                    locale?: 'en' | 'de' | undefined;
                  };
                };
                output:
                  | {
                      started: true;
                      plan: {
                        plan: 'month' | 'year' | 'free';
                        status: 'active' | 'past_due' | 'paused';
                        until: string | null;
                        syncs: boolean;
                        given: boolean;
                        ends?: boolean | undefined;
                        store?: 'web' | 'google_play' | undefined;
                        trial?: boolean | undefined;
                        deletes?: string | undefined;
                        trialUntil?: string | undefined;
                        admin?: boolean | undefined;
                      };
                    }
                  | {
                      started: false;
                      reason:
                        | 'off'
                        | 'has_plan'
                        | 'used'
                        | 'unverified'
                        | 'throwaway'
                        | 'cap'
                        | 'no_account';
                      plan: {
                        plan: 'month' | 'year' | 'free';
                        status: 'active' | 'past_due' | 'paused';
                        until: string | null;
                        syncs: boolean;
                        given: boolean;
                        ends?: boolean | undefined;
                        store?: 'web' | 'google_play' | undefined;
                        trial?: boolean | undefined;
                        deletes?: string | undefined;
                        trialUntil?: string | undefined;
                        admin?: boolean | undefined;
                      } | null;
                    };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/billing/portal': {
          $post:
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  url: string;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/billing/sandbox/plan': {
          $post:
            | {
                input: {
                  json: {
                    ref: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    ref: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    ref: string;
                  };
                };
                output: {
                  plan: {
                    plan: 'month' | 'year' | 'free';
                    status: 'active' | 'past_due' | 'paused';
                    until: string | null;
                    syncs: boolean;
                    given: boolean;
                    ends?: boolean | undefined;
                    store?: 'web' | 'google_play' | undefined;
                    trial?: boolean | undefined;
                    deletes?: string | undefined;
                    trialUntil?: string | undefined;
                    admin?: boolean | undefined;
                  } | null;
                  prices: {
                    id: 'month' | 'year';
                    amount: number;
                    currency: string;
                  }[];
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/billing/sandbox': {
          $post:
            | {
                input: {
                  json: {
                    ref: string;
                    kind: 'cancelled' | 'paid' | 'failed';
                    price?: 'year' | 'month' | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    ref: string;
                    kind: 'cancelled' | 'paid' | 'failed';
                    price?: 'year' | 'month' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    ref: string;
                    kind: 'cancelled' | 'paid' | 'failed';
                    price?: 'year' | 'month' | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/sync/pull': {
          $post:
            | {
                input: {};
                output: Uint8Array<ArrayBuffer>;
                outputFormat: 'body';
                status: 200;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 415;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 426;
              };
        };
      } & {
        '/sync/events': {
          $get: {
            input: {};
            output: {};
            outputFormat: string;
            status: StatusCode;
          };
        };
      } & {
        '/sync/push': {
          $post:
            | {
                input: {};
                output: Uint8Array<ArrayBuffer>;
                outputFormat: 'body';
                status: 200;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 415;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 426;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400 | 403 | 413;
              };
        };
      } & {
        '/sync/forget': {
          $post:
            | {
                input: {};
                output: Uint8Array<ArrayBuffer>;
                outputFormat: 'body';
                status: 200;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 415;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 426;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/push/key': {
          $get: {
            input: {};
            output: {
              key: string;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/push/subscription': {
          $get: {
            input: {};
            output: {
              subscribed: boolean;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/push/subscription': {
          $put:
            | {
                input: {
                  json: {
                    endpoint: string;
                    keys: {
                      p256dh: string;
                      auth: string;
                    };
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    endpoint: string;
                    keys: {
                      p256dh: string;
                      auth: string;
                    };
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      } & {
        '/push/subscription': {
          $delete: {
            input: {};
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      } & {
        '/push/wake': {
          $get: {
            input: {};
            output: {
              vapidKey: string;
              fcmProject: string | null;
              transport: WakeSubscription['transport'] | null;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/push/wake': {
          $put:
            | {
                input: {
                  json:
                    | {
                        transport: 'unifiedpush';
                        endpoint: string;
                        keys: {
                          p256dh: string;
                          auth: string;
                        };
                      }
                    | {
                        transport: 'fcm';
                        token: string;
                      };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json:
                    | {
                        transport: 'unifiedpush';
                        endpoint: string;
                        keys: {
                          p256dh: string;
                          auth: string;
                        };
                      }
                    | {
                        transport: 'fcm';
                        token: string;
                      };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              };
        };
      } & {
        '/push/wake': {
          $delete: {
            input: {};
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      } & {
        '/reminders': {
          $get: {
            input: {};
            output: {
              reminders: {
                token: string;
                fire_at: string;
              }[];
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/reminders': {
          $put:
            | {
                input: {
                  json: {
                    reminders: {
                      token: string;
                      fire_at: string;
                    }[];
                    events?:
                      | {
                          token: string;
                          fire_at: string;
                        }[]
                      | undefined;
                    protocol?: number | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    reminders: {
                      token: string;
                      fire_at: string;
                    }[];
                    events?:
                      | {
                          token: string;
                          fire_at: string;
                        }[]
                      | undefined;
                    protocol?: number | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 426;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/spaces/:space/files/:id': {
          $put:
            | {
                input: {
                  param: {
                    space: string;
                    id: string;
                  };
                } & {
                  query: {
                    item: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    space: string;
                    id: string;
                  };
                } & {
                  query: {
                    item: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 402;
              };
        };
      } & {
        '/spaces/:space/files/:id': {
          $get: {
            input: {
              param: {
                space: string;
                id: string;
              };
            };
            output: ReadableStream<Uint8Array<ArrayBufferLike>>;
            outputFormat: 'body';
            status: 200;
          };
        };
      } & {
        '/spaces/:space/files/:id': {
          $delete: {
            input: {
              param: {
                space: string;
                id: string;
              };
            };
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      } & {
        '/spaces/:space/files/:id/copy': {
          $post:
            | {
                input: {
                  param: {
                    space: string;
                    id: string;
                  };
                } & {
                  json: {
                    from: string;
                    item: string;
                    source?: string | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    space: string;
                    id: string;
                  };
                } & {
                  json: {
                    from: string;
                    item: string;
                    source?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 402;
              };
        };
      } & {
        '/files/missing': {
          $post: {
            input: {
              json: {
                files: {
                  space: string;
                  id: string;
                }[];
              };
            };
            output: {
              missing: {
                space: string;
                id: string;
              }[];
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/spaces/:id/link': {
          $get:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  link: {
                    id: string;
                    expiresAt: string | null;
                    createdAt: string;
                    opens?: number | undefined;
                    lastOpenedAt?: string | null | undefined;
                  } | null;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/spaces/:id/link': {
          $post:
            | {
                input: {
                  json: {
                    id: string;
                    token: string;
                    sealed: string;
                    expiresAt: string | null;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    id: string;
                    token: string;
                    sealed: string;
                    expiresAt: string | null;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/spaces/:id/link': {
          $put:
            | {
                input: {
                  json: {
                    sealed?: string | undefined;
                    expiresAt?: string | null | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  json: {
                    sealed?: string | undefined;
                    expiresAt?: string | null | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    sealed?: string | undefined;
                    expiresAt?: string | null | undefined;
                  };
                } & {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/spaces/:id/link': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              };
        };
      } & {
        '/view/:token': {
          $get:
            | {
                input: {
                  param: {
                    token: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    token: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    token: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  param: {
                    token: string;
                  };
                };
                output: {
                  link: string;
                  space: string;
                  sealed: string;
                  records: {
                    id: string;
                    key_id: string;
                    seq: number;
                    ciphertext: string;
                  }[];
                  purged: string[];
                  cursor: number;
                  more: boolean;
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/view/:token/files/:id': {
          $get:
            | {
                input: {
                  param: {
                    token: string;
                    id: string;
                  };
                };
                output: ReadableStream<Uint8Array<ArrayBufferLike>>;
                outputFormat: 'body';
                status: 200;
              }
            | {
                input: {
                  param: {
                    token: string;
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    token: string;
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    token: string;
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              };
        };
      } & {
        '/view/:token/events': {
          $get:
            | {
                input: {
                  param: {
                    token: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    token: string;
                  };
                };
                output: {};
                outputFormat: string;
                status: StatusCode;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/calendar/fetch': {
          $post:
            | {
                input: {
                  json: {
                    url: string;
                    etag?: string | undefined;
                    lastModified?: string | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    url: string;
                    etag?: string | undefined;
                    lastModified?: string | undefined;
                  };
                };
                output: {
                  status: 200 | 304;
                  body: string;
                  etag: string | undefined;
                  lastModified: string | undefined;
                };
                outputFormat: 'json';
                status: 200;
              }
            | {
                input: {
                  json: {
                    url: string;
                    etag?: string | undefined;
                    lastModified?: string | undefined;
                  };
                };
                output: {
                  error: CalendarFetchError;
                  upstreamStatus: number | null;
                };
                outputFormat: 'json';
                status: 400 | 422;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/link-title': {
          $post:
            | {
                input: {
                  json: {
                    url: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    url: string;
                  };
                };
                output: {
                  title: string | null;
                };
                outputFormat: 'json';
                status: 200;
              }
            | {
                input: {
                  json: {
                    url: string;
                  };
                };
                output: {
                  error: LinkTitleError;
                };
                outputFormat: 'json';
                status: 400 | 422;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/two-step': {
          $get: {
            input: {};
            output: {
              on: boolean;
              since: string | null;
              backupCodes: number;
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/two-step/setup': {
          $post:
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {};
                output: {
                  secret: string;
                  uri: string;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/two-step/confirm': {
          $post:
            | {
                input: {
                  json: {
                    code: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    code: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 400;
              }
            | {
                input: {
                  json: {
                    code: string;
                  };
                };
                output: {
                  codes: string[];
                };
                outputFormat: 'json';
                status: 200;
              };
        };
      } & {
        '/two-step/backup-codes': {
          $post:
            | {
                input: {};
                output: {
                  codes: string[];
                };
                outputFormat: 'json';
                status: 200;
              }
            | {
                input: {};
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              };
        };
      } & {
        '/two-step': {
          $delete: {
            input: {};
            output: null;
            outputFormat: 'body';
            status: 204;
          };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/app/releases': {
          $get:
            | {
                input: {};
                output: {
                  readonly error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  tag_name: string;
                  html_url: string;
                  published_at: string;
                  assets: {
                    name: string;
                    size: number;
                    browser_download_url: string;
                  }[];
                }[];
                outputFormat: 'json';
                status: ContentfulStatusCode;
              }
            | {
                input: {};
                output: {
                  readonly error: 'unavailable';
                };
                outputFormat: 'json';
                status: 502;
              };
        };
      } & {
        '/app/latest': {
          $get:
            | {
                input: {};
                output: {
                  readonly error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  readonly error: 'unavailable';
                };
                outputFormat: 'json';
                status: 502;
              }
            | {
                input: {};
                output: {
                  linux: {
                    tag: string;
                    version: string | null;
                    file: {
                      name: string;
                      size: number;
                      browser_download_url: string;
                    };
                    published: string;
                  } | null;
                  windows: {
                    tag: string;
                    version: string | null;
                    file: {
                      name: string;
                      size: number;
                      browser_download_url: string;
                    };
                    published: string;
                  } | null;
                  wear: {
                    tag: string;
                    version: string | null;
                    file: {
                      name: string;
                      size: number;
                      browser_download_url: string;
                    };
                    published: string;
                  } | null;
                  tag: string;
                  build: number;
                  version: string | null;
                  commit: string | null;
                  apk: {
                    name: string;
                    size: number;
                    browser_download_url: string;
                  };
                  published: string;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/app/latest.apk': {
          $get:
            | {
                input: {};
                output: {
                  readonly error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {};
                output: {
                  readonly error: 'unavailable';
                };
                outputFormat: 'json';
                status: 502;
              }
            | {
                input: {};
                output: undefined;
                outputFormat: 'redirect';
                status: 302;
              };
        };
      } & {
        '/app/latest/:platform{linux|windows|wear}': {
          $get:
            | {
                input: {
                  param: {
                    platform: string;
                  };
                };
                output: {
                  readonly error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    platform: string;
                  };
                };
                output: {
                  readonly error: 'unavailable';
                };
                outputFormat: 'json';
                status: 502;
              }
            | {
                input: {
                  param: {
                    platform: string;
                  };
                };
                output: undefined;
                outputFormat: 'redirect';
                status: 302;
              };
        };
      } & {
        '/app/download/:tag/:name': {
          $get: {
            input: {
              param: {
                tag: string;
              } & {
                name: string;
              };
            };
            output: {};
            outputFormat: string;
            status: StatusCode;
          };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/feedback': {
          $post:
            | {
                input: {
                  json: {
                    id: string;
                    locale: string;
                    mode: 'local' | 'synced';
                    device?:
                      | {
                          version: string;
                          platform: string;
                          device?: string | undefined;
                          language: string;
                          errors: string[];
                        }
                      | undefined;
                    email?: string | undefined;
                    key: string;
                    text: string;
                    error?: string | undefined;
                    screenshot?:
                      | {
                          type: 'image/png' | 'image/jpeg' | 'image/webp';
                          data: string;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    id: string;
                    locale: string;
                    mode: 'local' | 'synced';
                    device?:
                      | {
                          version: string;
                          platform: string;
                          device?: string | undefined;
                          language: string;
                          errors: string[];
                        }
                      | undefined;
                    email?: string | undefined;
                    key: string;
                    text: string;
                    error?: string | undefined;
                    screenshot?:
                      | {
                          type: 'image/png' | 'image/jpeg' | 'image/webp';
                          data: string;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    id: string;
                    locale: string;
                    mode: 'local' | 'synced';
                    device?:
                      | {
                          version: string;
                          platform: string;
                          device?: string | undefined;
                          language: string;
                          errors: string[];
                        }
                      | undefined;
                    email?: string | undefined;
                    key: string;
                    text: string;
                    error?: string | undefined;
                    screenshot?:
                      | {
                          type: 'image/png' | 'image/jpeg' | 'image/webp';
                          data: string;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 409;
              }
            | {
                input: {
                  json: {
                    id: string;
                    locale: string;
                    mode: 'local' | 'synced';
                    device?:
                      | {
                          version: string;
                          platform: string;
                          device?: string | undefined;
                          language: string;
                          errors: string[];
                        }
                      | undefined;
                    email?: string | undefined;
                    key: string;
                    text: string;
                    error?: string | undefined;
                    screenshot?:
                      | {
                          type: 'image/png' | 'image/jpeg' | 'image/webp';
                          data: string;
                        }
                      | undefined;
                  };
                };
                output: {
                  id: string;
                };
                outputFormat: 'json';
                status: 200 | 201;
              };
        };
      } & {
        '/feedback/threads/:id': {
          $post:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    messageId: string;
                    key: string;
                    text: string;
                    error?: string | undefined;
                    screenshot?:
                      | {
                          type: 'image/png' | 'image/jpeg' | 'image/webp';
                          data: string;
                        }
                      | undefined;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    messageId: string;
                    key: string;
                    text: string;
                    error?: string | undefined;
                    screenshot?:
                      | {
                          type: 'image/png' | 'image/jpeg' | 'image/webp';
                          data: string;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    messageId: string;
                    key: string;
                    text: string;
                    error?: string | undefined;
                    screenshot?:
                      | {
                          type: 'image/png' | 'image/jpeg' | 'image/webp';
                          data: string;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    messageId: string;
                    key: string;
                    text: string;
                    error?: string | undefined;
                    screenshot?:
                      | {
                          type: 'image/png' | 'image/jpeg' | 'image/webp';
                          data: string;
                        }
                      | undefined;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              };
        };
      } & {
        '/feedback/replies': {
          $post:
            | {
                input: {
                  json: {
                    key: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  json: {
                    key: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  json: {
                    key: string;
                  };
                };
                output: {
                  threads: {
                    id: string;
                    status: 'sent' | 'replied' | 'fixed';
                    fixedIn: string | null;
                    createdAt: string;
                    messages: {
                      id: string;
                      team: boolean;
                      text: string;
                      at: string;
                      screenshot: boolean;
                      error: boolean;
                    }[];
                  }[];
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/feedback/admin': {
          $get: {
            input: {};
            output: {
              items: {
                id: string;
                status: FeedbackInboxStatus;
                fixedIn: string | null;
                locale: string;
                mode: 'local' | 'synced';
                createdAt: string;
                lastMessageAt: string;
                preview: string;
                draft: boolean;
              }[];
            };
            outputFormat: 'json';
            status: ContentfulStatusCode;
          };
        };
      } & {
        '/feedback/admin/:id': {
          $get:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  email: {
                    address: string;
                    account: boolean;
                  } | null;
                  device: {
                    version: string;
                    platform: string;
                    device?: string | undefined;
                    language: string;
                    errors: string[];
                  } | null;
                  messages: {
                    id: string;
                    team: boolean;
                    text: string;
                    at: string;
                    error: string | null;
                    screenshot: boolean;
                  }[];
                  draft: {
                    text: string;
                    by: string | null;
                    at: string;
                  } | null;
                  createdAt: string;
                  mode: 'local' | 'synced';
                  status: FeedbackInboxStatus;
                  id: string;
                  locale: string;
                  fixedIn: string | null;
                  lastMessageAt: string;
                };
                outputFormat: 'json';
                status: ContentfulStatusCode;
              };
        };
      } & {
        '/feedback/admin/:id/screenshot/:message': {
          $get:
            | {
                input: {
                  param: {
                    id: string;
                    message: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                    message: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                    message: string;
                  };
                };
                output: Uint8Array<ArrayBuffer>;
                outputFormat: 'body';
                status: 200;
              };
        };
      } & {
        '/feedback/admin/:id/draft': {
          $put:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    text: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    text: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    text: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/feedback/admin/:id/draft': {
          $delete:
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/feedback/admin/:id/reply': {
          $post:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    text: string;
                  };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    text: string;
                  };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json: {
                    text: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      } & {
        '/feedback/admin/:id/status': {
          $post:
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json:
                    | {
                        status: 'fixed';
                        version: string;
                      }
                    | {
                        status: 'closed';
                      }
                    | {
                        status: 'open';
                      };
                };
                output: null;
                outputFormat: 'body';
                status: 204;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json:
                    | {
                        status: 'fixed';
                        version: string;
                      }
                    | {
                        status: 'closed';
                      }
                    | {
                        status: 'open';
                      };
                };
                output: {
                  error: 'not_found';
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    id: string;
                  };
                } & {
                  json:
                    | {
                        status: 'fixed';
                        version: string;
                      }
                    | {
                        status: 'closed';
                      }
                    | {
                        status: 'open';
                      };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              };
        };
      },
      '/api'
    >
  | MergeSchemaPath<
      {
        '/models/:file{[0-9a-f]{64}\\.gz}': {
          $get:
            | {
                input: {
                  param: {
                    file: string;
                  };
                };
                output: undefined;
                outputFormat: 'redirect';
                status: 302;
              }
            | {
                input: {
                  param: {
                    file: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 404;
              }
            | {
                input: {
                  param: {
                    file: string;
                  };
                };
                output: {
                  error: string;
                };
                outputFormat: 'json';
                status: 429;
              }
            | {
                input: {
                  param: {
                    file: string;
                  };
                };
                output: ReadableStream<any>;
                outputFormat: 'body';
                status: 200;
              };
        };
      },
      '/api'
    >,
  '/api',
  '/api/version'
>;
