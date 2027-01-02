import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  studioSession,
  studioSignIn,
  type Challenge,
} from "@arcavin/api-client";
import "./accounts.css";

export function Username() {
  return (
    <label>
      Username
      <input
        name="username"
        required
        minLength={3}
        maxLength={64}
        pattern="[a-zA-Z0-9][a-zA-Z0-9._\-]{2,63}"
        title="3–64 letters, digits, dots, hyphens or underscores. Start with a letter or digit."
        autoCapitalize="none"
        spellCheck={false}
        autoComplete="username"
      />
    </label>
  );
}
export function AccountForm({
  token,
  onReady,
  disabled,
}: {
  token?: string;
  onReady: (key: string) => void;
  disabled: boolean;
}) {
  const [claim, setClaim] = useState(false),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false);
  const [challenge, setChallenge] = useState<Challenge>();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (challenge) heading.current?.focus();
  }, [challenge]);
  const setup = claim || !!token;
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending || disabled) return;
    const form = e.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    if (setup && fields.password !== fields.confirm) {
      setError("The passwords do not match.");
      return;
    }
    delete fields.confirm;
    setPending(true);
    setError("");
    try {
      const passkey =
        (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ===
        "passkey";
      let proof;
      if (challenge) {
        if (passkey) {
          const credential = challenge.enroll
            ? await navigator.credentials.create({
                publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
                  challenge.options as PublicKeyCredentialCreationOptionsJSON,
                ),
              })
            : await navigator.credentials.get({
                publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(
                  challenge.options as PublicKeyCredentialRequestOptionsJSON,
                ),
              });
          if (!(credential instanceof PublicKeyCredential)) throw new Error();
          proof = { credential: credential.toJSON() };
        } else {
          if (!fields.factor) {
            setError("Enter a code to continue.");
            return;
          }
          proof = { code: fields.factor };
        }
        delete fields.factor;
      }
      const handle = token
        ? await studioSession("password", fields, token)
        : await studioSignIn(claim ? "claim" : "login", { ...fields, proof });
      if (typeof handle !== "string") {
        setChallenge(handle);
        return;
      }
      setChallenge(undefined);
      form.reset();
      onReady(handle);
    } catch (err) {
      setError(
        err instanceof DOMException
          ? "Passkey verification was cancelled or unavailable. Try again or use a code."
          : err instanceof ApiError && err.status === 401
            ? "Check your credentials or code. After repeated attempts, wait five minutes."
            : err instanceof ApiError && err.status === 400
              ? "Check your username and choose a longer, unique passphrase."
              : "Unable to complete sign-in. Check your connection and try again.",
      );
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="account-form">
      {!token && (
        <div className="account-tabs">
          {[false, true].map((mode) => (
            <button
              type="button"
              key={String(mode)}
              aria-pressed={mode === claim}
              disabled={pending}
              onClick={() => {
                setChallenge(undefined);
                setClaim(mode);
                setError("");
              }}
            >
              {mode ? "Set up or recover" : "Sign in"}
            </button>
          ))}
        </div>
      )}
      <form key={String(claim)} onSubmit={submit}>
        <div hidden={!!challenge}>
          {claim && (
            <>
              <p>
                Use the one-time code from your administrator. For first owner
                setup or owner recovery, generate a code on the server.
              </p>
              <label>
                One-time code
                <input
                  name="code"
                  type="password"
                  autoComplete="one-time-code"
                  required
                  maxLength={128}
                />
              </label>
            </>
          )}
          {token ? (
            <label>
              Current password
              <input
                type="password"
                name="current"
                autoComplete="current-password"
                required
              />
            </label>
          ) : (
            <Username />
          )}
          <label>
            {setup ? "New password" : "Password"}
            <input
              type="password"
              name="password"
              required
              autoComplete={setup ? "new-password" : "current-password"}
              minLength={setup ? 15 : 1}
              maxLength={256}
            />
          </label>
          {setup && (
            <>
              <p>
                Use a unique passphrase of 15–256 characters. This will revoke
                all previous sessions and API tokens for this account.
              </p>
              <label>
                Confirm password
                <input
                  type="password"
                  name="confirm"
                  autoComplete="new-password"
                  required
                />
              </label>
            </>
          )}
        </div>
        {challenge && (
          <section className="factor">
            <h3 tabIndex={-1} ref={heading}>
              {challenge.enroll
                ? "Set up two-step sign-in"
                : "Verify your sign-in"}
            </h3>
            {challenge.enroll && (
              <>
                <p>
                  Save these single-use recovery codes somewhere private. You
                  won’t see them again.
                </p>
                <pre aria-label="Recovery codes">
                  {challenge.recovery.join("\n")}
                </pre>
                <label>
                  <input type="checkbox" required /> I saved my recovery codes
                </label>
                <p>
                  Choose a passkey or an authenticator app. Finish within five
                  minutes.
                </p>
              </>
            )}
            {!challenge.enroll && (
              <p>
                Use your second factor or a single-use recovery code within five
                minutes.
              </p>
            )}
            {!!challenge.options &&
              typeof PublicKeyCredential !== "undefined" &&
              typeof PublicKeyCredential.parseCreationOptionsFromJSON ===
                "function" && (
                <button
                  className="primary"
                  value="passkey"
                  disabled={pending || disabled}
                >
                  {challenge.enroll ? "Create passkey" : "Use passkey"}
                </button>
              )}
            {challenge.secret && (
              <>
                <p>
                  For an authenticator app, enter this setup key and use the
                  six-digit code.
                </p>
                <code>{challenge.secret}</code>
              </>
            )}
            <label>
              {challenge.enroll
                ? "Authenticator code"
                : challenge.options
                  ? "Recovery code"
                  : "Authenticator or recovery code"}
              <input
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                name="factor"
                autoComplete="one-time-code"
                autoCapitalize="none"
                maxLength={64}
                spellCheck={false}
              />
            </label>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                setChallenge(undefined);
                setError("");
              }}
            >
              Start over
            </button>
          </section>
        )}
        {error && (
          <p role="alert" className="access-error">
            {error}
          </p>
        )}
        <button className="primary" disabled={disabled || pending}>
          {pending
            ? "Please wait…"
            : challenge
              ? "Verify code"
              : token
                ? "Update password"
                : claim
                  ? "Set password"
                  : "Sign in to Studio"}
        </button>
      </form>
    </div>
  );
}
