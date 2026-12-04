import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { hasVault } from '@crypt/core';
import type { VaultHandle } from '@crypt/core';
import { VAULT_DB_NAME } from '../vaultName';
import './searchField.css';

export interface SearchFieldProps {
  vault: VaultHandle;
  /** Called after verifyPassphrase and unlock both succeeded (Disguise's requestUnlockedMode). */
  onUnlocked: () => void;
  /** Opens the Setup_Screen. Offered only while no Vault exists. */
  onOpenSetup: () => void;
  /** Vault existence check. Defaults to crypt-core's hasVault on the app's database. */
  checkHasVault?: () => Promise<boolean>;
}

const NO_RESULTS_TEXT = 'No results';

function defaultCheckHasVault(): Promise<boolean> {
  return hasVault(VAULT_DB_NAME);
}

/**
 * Location search shown after the Reveal_Gesture. Every submission that does not
 * unlock the vault ends in the same No_Results_Message markup, whether or not a
 * vault exists, so the two cases cannot be told apart.
 */
export function SearchField({
  vault,
  onUnlocked,
  onOpenSetup,
  checkHasVault = defaultCheckHasVault,
}: SearchFieldProps) {
  const inputId = useId();
  const [text, setText] = useState('');
  const [noResults, setNoResults] = useState(false);
  // null while the existence check is pending: the setup link stays hidden.
  const [vaultExists, setVaultExists] = useState<boolean | null>(null);
  const busy = useRef(false);
  const checkRef = useRef(checkHasVault);
  checkRef.current = checkHasVault;

  useEffect(() => {
    let cancelled = false;
    checkRef.current().then(
      (exists) => {
        if (!cancelled) setVaultExists(exists);
      },
      () => {
        // An unreadable database is treated as "no vault yet".
        if (!cancelled) setVaultExists(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy.current) return;
    busy.current = true;
    const submitted = text;
    try {
      let exists = false;
      try {
        exists = await checkRef.current();
      } catch {
        exists = false;
      }
      if (exists && (await vault.verifyPassphrase(submitted))) {
        await vault.unlock(submitted);
        setText('');
        setNoResults(false);
        onUnlocked();
        return;
      }
    } catch {
      // Any failure looks like an ordinary empty search.
    } finally {
      busy.current = false;
    }
    setNoResults(true);
  };

  return (
    <div className="wx-search">
      <form className="wx-search-form" role="search" onSubmit={(e) => void submit(e)}>
        <label className="wx-search-label" htmlFor={inputId}>
          Search for a location
        </label>
        <div className="wx-search-row">
          <input
            id={inputId}
            className="wx-search-input"
            type="search"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setNoResults(false);
            }}
          />
          <button className="wx-search-button" type="submit">
            Search
          </button>
        </div>
      </form>
      <div role="status" className="wx-search-status">
        {noResults ? <p className="wx-no-results">{NO_RESULTS_TEXT}</p> : null}
      </div>
      {vaultExists === false ? (
        <button type="button" className="wx-link-button" onClick={onOpenSetup}>
          Add a saved location
        </button>
      ) : null}
    </div>
  );
}
