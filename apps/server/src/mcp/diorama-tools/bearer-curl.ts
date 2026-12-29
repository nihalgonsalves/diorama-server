export const bearerCurl = (token: string) => {
  const authorization = `Bearer ${token}`;
  return {
    authorization,
    curl: `curl --fail-with-body -sS -w '\\nHTTP %{http_code}\\n' -H 'Authorization: ${authorization}'`,
  };
};
