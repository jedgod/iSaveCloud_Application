import {useCallback, useRef, useState} from 'react';
import {ApiError} from '../../services/api-errors';
import {reauthenticate} from './auth.service';

type Resolver = {resolve: () => void; reject: (reason?: unknown) => void};

// Only an explicit step-up refusal from the server may trigger the prompt and the single retry.
const STEP_UP_CODES = new Set(['STEP_UP_REQUIRED', 'MFA_STEP_UP_REQUIRED']);

/**
 * Wraps an authenticated action that may fail with 403 STEP_UP_REQUIRED
 * (disabling MFA, regenerating recovery codes). On that specific failure it
 * shows a password prompt, calls /auth/reauthenticate to refresh the
 * session's step-up recency, then retries the action once.
 */
export function useStepUp(token: string) {
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requireMfaCode, setRequireMfaCode] = useState(false);
  const resolverRef = useRef<Resolver | null>(null);

  const promptForPassword = useCallback((needsMfa: boolean) => {
    setError(null);
    setRequireMfaCode(needsMfa);
    setVisible(true);
    return new Promise<void>((resolve, reject) => {
      resolverRef.current = {resolve, reject};
    });
  }, []);

  const onConfirm = useCallback(
    async (password: string, mfaCode?: string) => {
      setLoading(true);
      setError(null);
      try {
        await reauthenticate(token, password, mfaCode);
        setVisible(false);
        resolverRef.current?.resolve();
        resolverRef.current = null;
      } catch (confirmError) {
        if (confirmError instanceof ApiError && confirmError.code === 'MFA_REQUIRED') setRequireMfaCode(true);
        setError(confirmError instanceof Error ? confirmError.message : 'Unable to confirm your password.');
      } finally {
        setLoading(false);
      }
    },
    [token],
  );

  const onCancel = useCallback(() => {
    setVisible(false);
    resolverRef.current?.reject(new Error('Step-up confirmation was cancelled.'));
    resolverRef.current = null;
  }, []);

  const runWithStepUp = useCallback(
    async function runWithStepUp<T>(action: () => Promise<T>): Promise<T> {
      try {
        return await action();
      } catch (actionError) {
        if (actionError instanceof ApiError && actionError.status === 403 && actionError.code && STEP_UP_CODES.has(actionError.code)) {
          await promptForPassword(actionError.code === 'MFA_STEP_UP_REQUIRED');
          return action(); // the server refused the first attempt before running it, so this single retry cannot duplicate it
        }
        throw actionError;
      }
    },
    [promptForPassword],
  );

  return {
    runWithStepUp,
    stepUpModalProps: {visible, loading, error, onCancel, onConfirm, requireMfaCode},
  };
}
