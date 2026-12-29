import { type ReactNode, useId } from "react";

import { css } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

const styles = {
  section: css({ "& + &": { marginTop: "8" } }),
  header: hstack({ gap: "3", justify: "space-between", minHeight: "8" }),
  heading: css({
    margin: "0",
    fontSize: "heading-sm",
    lineHeight: "heading-sm",
    fontWeight: "semibold",
  }),
  description: css({ margin: "0", color: "text-secondary" }),
  body: css({ marginTop: "2" }),
  note: css({
    marginTop: "2",
    marginBottom: "0",
    color: "text-secondary",
    fontSize: "text-xs",
    lineHeight: "text-xs",
  }),
};

export const cardRowsStyle = css({
  padding: "0",
  margin: "0",
  listStyle: "none",
  borderWidth: "regular",
  borderStyle: "solid",
  borderColor: "border-secondary",
  borderRadius: "lg",
});

export const cardRowStyle = css({
  padding: "4",
  "&:not(:last-child)": {
    borderBottomWidth: "regular",
    borderBottomStyle: "solid",
    borderBottomColor: "border-secondary",
  },
});

export const Section = ({
  heading,
  description,
  action,
  note,
  children,
}: {
  heading: string;
  description?: string;
  action?: ReactNode;
  note?: string | undefined;
  children: ReactNode;
}) => {
  const headingId = useId();
  return (
    <section className={styles.section} aria-labelledby={headingId}>
      <div className={styles.header}>
        <h2 id={headingId} className={styles.heading}>
          {heading}
        </h2>
        {action}
      </div>
      {description !== undefined && <p className={styles.description}>{description}</p>}
      <div className={styles.body}>{children}</div>
      {note !== undefined && <p className={styles.note}>{note}</p>}
    </section>
  );
};

export const CardRows = ({ children }: { children: ReactNode }) => (
  <ul className={cardRowsStyle}>{children}</ul>
);

export const CardRow = ({ children }: { children: ReactNode }) => (
  <li className={cardRowStyle}>{children}</li>
);
