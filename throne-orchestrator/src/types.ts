export interface AgenyaRequest {
  repositoryPath: string;
  docsPath: string; // path to docs folder relative to repositoryPath

  requestType:
  | "new-product"
  | "feature"
  | "bug"
  | "improvement"

  request: string; // the request text
}
