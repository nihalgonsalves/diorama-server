"use client";

import { ArrowDown } from "lucide-react";

import { css, cva, cx } from "#styled-system/css";
import { hstack } from "#styled-system/patterns";

import copenhagenHouses from "../../assets/offsite/copenhagen-houses.svg?inline";
import copenhagenSky from "../../assets/offsite/copenhagen-sky.svg?inline";
import lisbonHouses from "../../assets/offsite/lisbon-houses.svg?inline";
import lisbonSky from "../../assets/offsite/lisbon-sky.svg?inline";

import { CursorAim } from "./cursor-aim.tsx";
import { useDemo } from "./demo-context.tsx";
import { names, type PlaceId, type Voter } from "./demo-state.ts";
import { paperFocus } from "./paper-focus.ts";
import { personFill } from "./person-colors.ts";
import { raising } from "./turning.ts";

const places: { id: PlaceId; name: string }[] = [
  { id: "lisbon", name: "Lisbon" },
  { id: "copenhagen", name: "Copenhagen" },
  { id: "lake-bled", name: "Lake Bled" },
];

const layers = [
  { image: lisbonSky, shows: "lisbon", isHouses: false },
  { image: copenhagenSky, shows: "copenhagen", isHouses: false },
  { image: lisbonHouses, shows: "lisbon", isHouses: true },
  { image: copenhagenHouses, shows: "copenhagen", isHouses: true },
] as const;

const voters: Voter[] = ["zoe", "ali", "sam", "kim", "jo", "maya", "you"];

const styles = {
  pictures: css({ position: "relative", height: "[5.25rem]", transformStyle: "preserve-3d" }),
  layer: cva({
    base: { position: "absolute", inset: "0" },
    variants: {
      height: {
        flat: {},
        lowered: { transform: "[translateZ(2px)]" },
        raised: { transform: "[translateZ(1rem)]" },
      },
    },
  }),
  picture: cva({
    base: {
      position: "absolute",
      inset: "0",
      width: "full",
      height: "full",
      objectFit: "cover",
      objectPosition: "[50% 20%]",
      transitionProperty: "[clip-path]",
      transitionDuration: "[0.8s]",
      _motionReduce: { transitionDuration: "[0s]" },
    },
    variants: {
      isShown: {
        true: { clipPath: "[inset(0 0 0 0)]" },
        false: { clipPath: "[inset(0 0 0 100%)]" },
      },
      hasShadow: {
        true: { filter: "[drop-shadow(0 0.25rem 0.25rem {colors.paper-shade-deep})]" },
      },
    },
  }),
  pin: css({
    transform: "[translateZ(0.5rem)]",
    position: "absolute",
    // Where Maya’s cursor clicks.
    bottom: "1",
    right: "[3.5rem]",
    display: "grid",
    placeItems: "center",
    width: "6",
    height: "6",
    borderRadius: "full",
    borderBottomLeftRadius: "[0]",
    background: "paper-sun",
    color: "paper-ink",
    fontSize: "text-xs",
    fontWeight: "bold",
  }),
  heading: hstack({
    justify: "space-between",
    paddingInline: "3",
    paddingBlockStart: "2",
  }),
  title: css({
    fontFamily: "[Georgia, 'Times New Roman', serif]",
    fontSize: "heading-md",
    lineHeight: "[1.5rem]",
  }),
  invitation: hstack({ gap: "1", fontSize: "text-xs", fontWeight: "medium" }),
  invitationIcon: css({ width: "3", height: "3" }),
  choice: cva({
    base: {
      flexShrink: "0",
      width: "[0.875rem]",
      height: "[0.875rem]",
      borderWidth: "thick",
      borderStyle: "solid",
      borderColor: "paper-ink",
      borderRadius: "full",
    },
    variants: { isChosen: { true: { background: "paper-orange" }, false: {} } },
  }),
  place: hstack({
    position: "relative",
    gap: "2",
    width: "full",
    height: "8",
    paddingInline: "3",
    paddingBlock: "0",
    borderStyle: "none",
    background: "background-ghost",
    color: "paper-ink",
    font: "inherit",
    fontSize: "text-sm",
    textAlign: "start",
    cursor: "pointer",
    _hover: { background: "paper-hover" },
    _pressed: { fontWeight: "bold" },
    _focusVisible: paperFocus,
  }),
  votes: hstack({ gap: "1", marginInlineStart: "auto" }),
  vote: css({
    display: "grid",
    placeItems: "center",
    minWidth: "[1.125rem]",
    height: "[1.125rem]",
    paddingInline: "1",
    borderRadius: "full",
    fontSize: "[0.625rem]",
    fontWeight: "bold",
    animation: "[appear 0.3s]",
  }),
  count: css({ srOnly: true }),
};

export const OffsitePage = () => {
  const { state, dispatch } = useDemo();
  const isRaised = state.view === "box";
  const housesHeight = isRaised ? "raised" : "lowered";
  return (
    <>
      <div className={styles.pictures}>
        <CursorAim target="picture" at="corner" />
        {layers.map(({ image, shows, isHouses }) => (
          <div
            key={image}
            className={cx(
              styles.layer({ height: isHouses ? housesHeight : "flat" }),
              raising({ isRaised }),
            )}
          >
            <img
              src={image}
              alt=""
              className={styles.picture({
                isShown: shows === state.picture,
                hasShadow: isHouses,
              })}
            />
          </div>
        ))}
        {state.comment !== "none" && (
          <span className={styles.pin} aria-hidden="true">
            1
          </span>
        )}
      </div>
      <div className={styles.heading}>
        <span className={styles.title}>Team offsite</span>
        {state.votes.you === undefined && (
          <span className={styles.invitation}>
            Vote for a place
            <ArrowDown className={styles.invitationIcon} aria-hidden="true" />
          </span>
        )}
      </div>
      {places.map(({ id, name }) => {
        const placeVoters = voters.filter((voter) => state.votes[voter] === id);
        return (
          <button
            key={id}
            type="button"
            className={styles.place}
            aria-pressed={state.votes.you === id}
            onClick={() => {
              dispatch({ type: "vote", place: id });
            }}
          >
            <span
              className={styles.choice({ isChosen: state.votes.you === id })}
              aria-hidden="true"
            />
            {name}
            <CursorAim target={`place-${id}`} at="row" />
            <span className={styles.count}>{placeVoters.length} votes</span>
            <span className={styles.votes} aria-hidden="true">
              {placeVoters.map((voter) => (
                <span key={voter} className={cx(styles.vote, personFill(voter))}>
                  {voter === "you" ? names.you : names[voter].charAt(0)}
                </span>
              ))}
            </span>
          </button>
        );
      })}
    </>
  );
};
