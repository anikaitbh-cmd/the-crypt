import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { VaultHandle } from '@crypt/core';
import { exportVault, VaultExorcisedError } from '@crypt/core';
import { Settings } from '../../src/settings/Settings';
import { SETUP_COMPLETE_KEY } from '../../src/setup/SetupScreen';

const newHandle = { id: 'new-handle' } as unknown as VaultHandle;

vi.mock('@crypt/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@crypt/core')>();
  return {
    ...actual,
    exportVault: vi.fn(),
    openVault: vi.fn(() => newHandle),
  };
});

interface FakeVault {
  verifyPassphrase: ReturnType<typeof vi.fn>;
  exorcise: ReturnType<typeof vi.fn>;
  unlock: ReturnType<typeof vi.fn>;
}

function makeVault(overrides: Partial<FakeVault> = {}): FakeVault {
  return {
    verifyPassphrase: vi.fn(async () => true),
    exorcise: vi.fn(async () => undefined),
    unlock: vi.fn(async () => undefined),
    ...overrides,
  };
}

function renderSettings(vault: FakeVault, onErased = vi.fn()) {
  render(<Settings vault={vault as unknown as VaultHandle} onErased={onErased} />);
  return onErased;
}

function openErase() {
  // The collapsed panel has the only "Erase everything" button.
  fireEvent.click(screen.getByRole('button', { name: 'Erase everything' }));
}

function typeErasePasscode(value: string) {
  fireEvent.change(screen.getByLabelText('Passcode'), { target: { value } });
}

function submitErase() {
  const buttons = screen.getAllByRole('button', { name: 'Erase everything' });
  fireEvent.click(buttons[buttons.length - 1]!);
}

describe('Settings', () => {
  let createObjectURL: ReturnType<typeof vi.fn>;
  let revokeObjectURL: ReturnType<typeof vi.fn>;
  let clickedDownloads: string[];

  beforeEach(() => {
    // Node 25 defines its own global localStorage, which shadows jsdom's. Use an in-memory one.
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, String(value)),
      removeItem: (key: string) => void data.delete(key),
      clear: () => data.clear(),
    });
    localStorage.setItem(SETUP_COMPLETE_KEY, '1');

    createObjectURL = vi.fn(() => 'blob:fake');
    revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;

    clickedDownloads = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clickedDownloads.push(this.download);
    });
    vi.mocked(exportVault).mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('export', () => {
    // **Validates: Requirements 9.2, 9.3**
    it('calls exportVault and downloads a neutrally named file', async () => {
      vi.mocked(exportVault).mockResolvedValue(new Uint8Array([1, 2, 3]));
      const vault = makeVault();
      renderSettings(vault);

      fireEvent.change(screen.getByLabelText('Export passphrase'), {
        target: { value: 'secret phrase' },
      });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      });

      expect(exportVault).toHaveBeenCalledTimes(1);
      expect(exportVault).toHaveBeenCalledWith(vault, 'secret phrase');
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickedDownloads).toHaveLength(1);
      expect(clickedDownloads[0]).toMatch(/^backup-\d{4}-\d{2}-\d{2}\.bin$/);
      expect(clickedDownloads[0]!.toLowerCase()).not.toContain('witness');
    });

    // **Validates: Requirements 9.2**
    it('shows "Export failed" and starts no download when exportVault throws', async () => {
      vi.mocked(exportVault).mockRejectedValue(new Error('boom'));
      renderSettings(makeVault());

      fireEvent.change(screen.getByLabelText('Export passphrase'), { target: { value: 'x' } });
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Export' }));
      });

      expect(screen.getByText('Export failed')).toBeTruthy();
      expect(createObjectURL).not.toHaveBeenCalled();
      expect(clickedDownloads).toHaveLength(0);
    });
  });

  describe('erase everything', () => {
    // **Validates: Requirements 10.3, 10.4, 10.8**
    it('with the correct passcode exorcises, clears the setup flag, and hands over a new handle', async () => {
      const vault = makeVault();
      const onErased = renderSettings(vault);

      openErase();
      typeErasePasscode('1234567');
      await act(async () => submitErase());

      expect(vault.verifyPassphrase).toHaveBeenCalledWith('1234567');
      expect(vault.exorcise).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();
      expect(onErased).toHaveBeenCalledTimes(1);
      expect(onErased).toHaveBeenCalledWith(newHandle);
      expect(vault.unlock).not.toHaveBeenCalled();
    });

    // **Validates: Requirements 10.5**
    it('with a wrong passcode shows "Passcode is wrong" and leaves the vault unchanged', async () => {
      const vault = makeVault({ verifyPassphrase: vi.fn(async () => false) });
      const onErased = renderSettings(vault);

      openErase();
      typeErasePasscode('0000000');
      await act(async () => submitErase());

      expect(screen.getByText('Passcode is wrong')).toBeTruthy();
      expect(vault.exorcise).not.toHaveBeenCalled();
      expect(onErased).not.toHaveBeenCalled();
      expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBe('1');
      expect(vault.unlock).not.toHaveBeenCalled();
    });

    // **Validates: Requirements 10.6**
    it('cancel leaves everything unchanged', async () => {
      const vault = makeVault();
      const onErased = renderSettings(vault);

      openErase();
      typeErasePasscode('1234567');
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

      expect(vault.verifyPassphrase).not.toHaveBeenCalled();
      expect(vault.exorcise).not.toHaveBeenCalled();
      expect(onErased).not.toHaveBeenCalled();
      expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBe('1');
      expect(screen.queryByLabelText('Passcode')).toBeNull();
      expect(vault.unlock).not.toHaveBeenCalled();
    });

    // **Validates: Requirements 10.9**
    it('treats VaultExorcisedError as success: new handle, flag cleared', async () => {
      const vault = makeVault({
        exorcise: vi.fn(async () => {
          throw new VaultExorcisedError();
        }),
      });
      const onErased = renderSettings(vault);

      openErase();
      typeErasePasscode('1234567');
      await act(async () => submitErase());

      expect(localStorage.getItem(SETUP_COMPLETE_KEY)).toBeNull();
      expect(onErased).toHaveBeenCalledTimes(1);
      expect(onErased).toHaveBeenCalledWith(newHandle);
      expect(vault.unlock).not.toHaveBeenCalled();
    });
  });

  // **Validates: Requirements 9.2, 10.3**
  it('renders no Import control', () => {
    renderSettings(makeVault());

    expect(screen.queryByText(/import/i)).toBeNull();
    expect(screen.queryByLabelText(/import/i)).toBeNull();
    expect(screen.queryByRole('button', { name: /import/i })).toBeNull();
    expect(document.querySelector('input[type="file"]')).toBeNull();
  });
});
