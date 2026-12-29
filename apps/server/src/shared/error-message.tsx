import { css } from "#styled-system/css";

const errorStyle = css({
  marginTop: "2",
  marginBottom: "0",
  color: "text-danger",
  fontSize: "text-xs",
});

export const ErrorMessage = ({ message }: { message: string | undefined }) =>
  message === undefined ? null : (
    <p role="alert" className={errorStyle}>
      {message}
    </p>
  );
