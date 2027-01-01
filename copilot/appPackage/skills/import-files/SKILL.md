---
name: import-files
description: Bring a person's own files into Explore and ask them what a file leaves out. Use when the user gives SharePoint or OneDrive links to import, asks whether an import is finished, when list_documents shows open_questions for a file, when something in their own file can't go on a map or be explained because the file doesn't say its datum, grid, depth reference or curve meaning, or when they want to change an answer they gave.
metadata:
  owner: explore-on-foundry
  version: "1"
---

# Import files, and ask what they leave out

A file often leaves out something its owner knows: which datum, what depths are measured from, what a curve is. Ask, and the file becomes fully usable. The user is an expert: ask plainly, don't explain geodesy.

## Import

1. Call `import_documents` with the links. Say that the files are private to them, and that reading takes seconds for a log or a surface, and about a minute for a PDF.
2. When they come back, or ask, call `list_documents`. If a file has `open_questions`, go on to the next part. If none does, offer one thing to ask about the file.

## Ask

1. Call `file_questions` with the file's `doc_id`.
2. Put up to three questions to the user in one message. For each: the question, what an answer unlocks (`an_answer_unlocks`), and the choices if there are any.
3. If there is a `suggested` answer or `what_the_files_say`, show it with its source, as evidence: "Casino 4.pdf, page 1 says GDA94. Is that right for this file too?" Another file's statement may not apply to this one.
4. Say that "I don't know" is fine. The file can still be searched.

**Never answer a question yourself,** and never call `answer_question` with something the user hasn't said. Not from general knowledge, not from what is usual in the area, and not because the evidence looks clear.

## Use the answer

1. Call `answer_question` once per answer, with what the user said.
2. If it returns `does_not_fit`, it was **not** kept. Give the reason in one sentence, and ask whether to change it or keep it anyway. Only after they say to keep it, call again with `keep_despite_doubt` true.
3. If it returns `it_puts`, say where that places things, so they can see if it's wrong.
4. Say what can be done now, and offer to do it: "The faults can be drawn underground. Shall I show them?"
5. If there are more questions, offer them. Don't insist.

When an answer depends on what the user said, say so: "at the depths you stated are from sea level". Never present it as the file's own statement.

## Later

- **To change an answer,** ask it again with the new one. "I don't know" takes it back.
- **When they share the file,** their answers go along as evidence, but don't count for anyone until a data steward approves them. Say that before they share.
