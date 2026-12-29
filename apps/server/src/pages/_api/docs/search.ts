export const GET = async (request: Request): Promise<Response> => {
  const query = new URL(request.url).searchParams.get("query");
  if (!query) return Response.json([]);
  const { searchDocs } = await import("../../../docs/search.ts");
  return Response.json(await searchDocs(query));
};
