export const foldEmail = (email: string) => email.toLowerCase();

const gmailDomains: ReadonlySet<string> = new Set(["gmail.com", "googlemail.com"]);

/** The same for addresses that likely reach one mailbox, such as `a.b+news@gmail.com` and `ab@gmail.com`. */
export const mailboxKey = (email: string) => {
  const folded = foldEmail(email);
  const at = folded.lastIndexOf("@");
  const domain = folded.slice(at + 1);
  const name = folded.slice(0, at).replace(/(?<=.)\+.*$/, "");
  return gmailDomains.has(domain) ? `${name.replaceAll(".", "")}@gmail.com` : `${name}@${domain}`;
};
