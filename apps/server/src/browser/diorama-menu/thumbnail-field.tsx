import type { UseMutationResult } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { css, cx } from "#styled-system/css";
import { button } from "#styled-system/recipes";

import { ErrorMessage } from "../../shared/error-message.tsx";
import { ThumbnailImage } from "../../shared/thumbnail-image.tsx";

import type { EditedDetails } from "./diorama-menu.tsx";
import { jpegUrlPrefix } from "./thumbnail-from-file.ts";

type ThumbnailChange = EditedDetails["thumbnail"];

const frame = {
  gridRow: "1",
  gridColumn: "[1 / -1]",
  width: "full",
  aspectRatio: "[1200 / 630]",
  borderWidth: "regular",
  borderRadius: "md",
} as const;

const styles = {
  field: css({ minWidth: "0", margin: "0", padding: "0", border: "none" }),
  label: css({ marginBottom: "1", padding: "0", fontWeight: "medium" }),
  area: css({
    display: "grid",
    gridTemplateColumns: "[auto 1fr]",
    justifyItems: "start",
    gap: "2",
  }),
  preview: css(frame, {
    objectFit: "cover",
    borderStyle: "solid",
    borderColor: "border-secondary",
  }),
  empty: css(frame, {
    borderStyle: "dashed",
    borderColor: "border-primary",
    background: "background-secondary",
    "[data-dropping] &": { borderColor: "ring-primary" },
  }),
  chooseInFrame: css({ gridRow: "1", gridColumn: "[1 / -1]", placeSelf: "center" }),
};

const holdsFiles = ({ dataTransfer }: { dataTransfer: DataTransfer | null }) =>
  dataTransfer?.types.includes("Files") === true;

/** Otherwise the browser leaves the app to open a file that misses the drop area. */
const refuseMissedFile = (event: DragEvent) => {
  if (event.defaultPrevented || !holdsFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
};

const shownImage = (current: string | undefined, change: ThumbnailChange) => {
  if (change === undefined) return current;
  return change.type === "replace" ? `${jpegUrlPrefix}${change.jpeg}` : undefined;
};

export const ThumbnailField = ({
  current,
  change,
  onChange,
  reading,
  disabled,
}: {
  current: string | undefined;
  change: ThumbnailChange;
  onChange: (change: ThumbnailChange) => void;
  reading: UseMutationResult<string, Error, File>;
  disabled: boolean;
}) => {
  const fileInput = useRef<HTMLInputElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const [isDropping, setIsDropping] = useState(false);
  const image = shownImage(current, change);
  const emptyFrame = <div className={styles.empty} />;
  useEffect(() => {
    window.addEventListener("dragover", refuseMissedFile);
    window.addEventListener("drop", refuseMissedFile);
    return () => {
      window.removeEventListener("dragover", refuseMissedFile);
      window.removeEventListener("drop", refuseMissedFile);
    };
  }, []);
  const read = (files: FileList | null) => {
    const file = files?.[0];
    if (file && !disabled && !reading.isPending) reading.mutate(file);
  };

  return (
    <fieldset className={styles.field} disabled={disabled}>
      <legend className={styles.label}>Image</legend>
      <input
        ref={fileInput}
        type="file"
        accept="image/*"
        hidden
        onChange={(event) => {
          read(event.target.files);
          event.target.value = "";
        }}
      />
      <div
        className={styles.area}
        data-dropping={isDropping ? "" : undefined}
        onDragOver={(event) => {
          if (!holdsFiles(event)) return;
          event.preventDefault();
          setIsDropping(true);
        }}
        onDragLeave={() => {
          setIsDropping(false);
        }}
        onDrop={(event) => {
          if (!holdsFiles(event)) return;
          event.preventDefault();
          setIsDropping(false);
          read(event.dataTransfer.files);
        }}
      >
        {image === undefined ? (
          emptyFrame
        ) : (
          <ThumbnailImage src={image} className={styles.preview} fallback={emptyFrame} />
        )}
        <button
          ref={chooseButton}
          type="button"
          className={cx(button(), image === undefined && styles.chooseInFrame)}
          onClick={() => fileInput.current?.click()}
        >
          {image === undefined ? "Choose image…" : "Replace…"}
        </button>
        {image !== undefined && (
          <button
            type="button"
            className={button({ variant: "ghost" })}
            disabled={reading.isPending}
            onClick={() => {
              reading.reset();
              onChange(current === undefined ? undefined : { type: "remove" });
              chooseButton.current?.focus();
            }}
          >
            Remove
          </button>
        )}
      </div>
      <ErrorMessage
        message={reading.isError ? "That file can’t be used as the image." : undefined}
      />
    </fieldset>
  );
};
