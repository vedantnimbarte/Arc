import { Button, ErrorNote } from '../ui';
import { sshErrorMessage } from './common';

interface SshErrorCardProps {
  hostName: string;
  /** The raw failure text; the card picks the plain sentence. */
  error: string;
  onRetry: () => void;
  onClose: () => void;
}

/** Error surface shown inside an SSH tab when the handshake fails or the
 *  channel closes abnormally. Distinct from `<SshConnectingOverlay>` —
 *  this stays mounted until the user retries or closes the tab. */
export function SshErrorCard({ hostName, error, onRetry, onClose }: SshErrorCardProps) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-bg-base p-6 animate-fade-in motion-reduce:animate-none">
      <div className="flex w-full max-w-[440px] flex-col gap-3 rounded-window bg-bg-panel p-5 shadow-sheet">
        <div className="font-display text-base font-semibold text-fg-base">
          Couldn't connect to {hostName}
        </div>
        <ErrorNote error={error} message={sshErrorMessage(error)} />
        <div className="flex items-center justify-end gap-2">
          <Button onClick={onClose}>Close tab</Button>
          <Button variant="primary" onClick={onRetry}>
            Try again
          </Button>
        </div>
      </div>
    </div>
  );
}
