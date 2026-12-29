const day = Temporal.Duration.from({ hours: 24 });

export const invitationLimits = {
  lifetime: Temporal.Duration.from({ hours: 7 * 24 }),
  emailsFromOnePerson: { count: 20, per: day },
  emailsToOneAddress: { count: 5, per: day },
  guestsAndInvitations: 50,
};

export const longestEmailWindow = day;
