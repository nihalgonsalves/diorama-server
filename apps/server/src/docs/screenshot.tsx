import { css } from "#styled-system/css";

import chatDark from "../assets/screenshots/chat-dark.webp";
import chatLight from "../assets/screenshots/chat-light.webp";
import commentsDark from "../assets/screenshots/comments-dark.webp";
import commentsLight from "../assets/screenshots/comments-light.webp";
import devicesDark from "../assets/screenshots/devices-dark.webp";
import devicesLight from "../assets/screenshots/devices-light.webp";
import libraryDark from "../assets/screenshots/library-dark.webp";
import libraryLight from "../assets/screenshots/library-light.webp";
import overviewDark from "../assets/screenshots/overview-dark.webp";
import overviewLight from "../assets/screenshots/overview-light.webp";

const images = {
  chat: { light: chatLight, dark: chatDark },
  overview: { light: overviewLight, dark: overviewDark },
  library: { light: libraryLight, dark: libraryDark },
  comments: { light: commentsLight, dark: commentsDark },
  devices: { light: devicesLight, dark: devicesDark },
};

const imageStyle = css({
  width: "full",
  height: "auto",
  marginBlock: "6",
  borderWidth: "regular",
  borderStyle: "solid",
  borderColor: "border-primary",
  borderRadius: "lg",
});

/** `pnpm docs:screenshots` takes them. */
export const Screenshot = ({ name, alt }: { name: keyof typeof images; alt: string }) => (
  <picture>
    <source srcSet={images[name].dark} media="(prefers-color-scheme: dark)" />
    <img src={images[name].light} alt={alt} className={imageStyle} />
  </picture>
);
