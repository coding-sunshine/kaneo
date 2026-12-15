/** Sent once at connect; clients read only the first 512 characters, so the routing rules come first. */
export const SERVER_INSTRUCTIONS =
  "Kaneo is the team's work tracker: tasks, projects, documents and topics. " +
  "When the person asks what is on their plate, what is new, whether anyone needs them, or how to plan their day, call get_my_day first. " +
  "For anything else, call search, then fetch with a result's id; send a plain sentence as the query. " +
  "Pass a file from the conversation in the file param of attach_task_file or attach_document_file; base64 only without one. " +
  "Call get_current before you draft or save a document, so you know what is approved on its topic. " +
  "Only a topic's current document is decided; never present a draft or a waiting proposal as decided. " +
  "Save a text with file_document, then call settle_document only after the author has answered what the draft is. " +
  "Put a file from the conversation into a document with attach_document_file, only when the person asks for it. " +
  "Attach a file from the conversation to a task with attach_task_file only when the person asks. " +
  "To mention someone, pass their ids from list_workspace_members as mentionUserIds; a plain @name notifies nobody. " +
  "Edit a document's text only when it is not on a topic; for a topic's document, save a revision with file_document. " +
  "For sprint or status questions call get_current_cycle, get_standup or get_project_analytics.";
