import { Dialog } from "@base-ui/react/dialog";
import type { TypeId } from "@diorama-server/core/type-ids";

import { button } from "#styled-system/recipes";

import { dialogStyles as styles } from "../../shared/dialog.ts";
import { notify } from "../toasts.tsx";
import { withVisibleCharacters } from "../visible-characters.ts";

import { UserData } from "./user-data.tsx";

export const UserDataDialog = ({
  dioramaId,
  title,
  onClose,
}: {
  dioramaId: TypeId<"dio">;
  title: string;
  onClose: () => void;
}) => (
  <Dialog.Root
    open
    onOpenChange={(open) => {
      if (!open) onClose();
    }}
  >
    <Dialog.Portal>
      <Dialog.Backdrop className={styles.backdrop} />
      <Dialog.Popup className={styles.wideDialog}>
        <Dialog.Title className={styles.title}>
          User data in “{withVisibleCharacters(title)}”
        </Dialog.Title>
        <UserData
          dioramaId={dioramaId}
          place="own-dialog"
          disabled={false}
          onCleared={() => {
            notify("User data deleted.");
          }}
        />
        <div className={styles.actions}>
          <Dialog.Close className={button()}>Close</Dialog.Close>
        </div>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
);
