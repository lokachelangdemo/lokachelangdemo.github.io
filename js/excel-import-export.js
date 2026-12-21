import { db } from "./firebase-config.js";
import { collection, getDocs, writeBatch, doc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.6.0/firebase-firestore.js";
import { showToast } from "./utilities.js";

export const EXCEL_COLUMNS = [
  "Question_ID", "Subject", "Category", "Chapter", "Ebook_ID",
  "Difficulty", "Question", "Option_A", "Option_B", "Option_C",
  "Option_D", "Correct_Answer", "Explanation", "Marks",
  "Negative_Marks", "Status"
];

const VALID_DIFFICULTIES = ["easy", "easy-medium", "medium", "medium-hard", "hard"];
const VALID_ANSWERS = ["A", "B", "C", "D"];

export function downloadMCQTemplate() {
  const sample = [{
    Question_ID: "MCQ-001",
    Subject: "Mathematics",
    Category: "Percentage",
    Chapter: "Basics",
    Ebook_ID: "ebook_pct_01",
    Difficulty: "easy-medium",
    Question: "If 25% of a number is 75, what is 40% of that number?",
    Option_A: "100",
    Option_B: "120",
    Option_C: "150",
    Option_D: "180",
    Correct_Answer: "B",
    Explanation: "Number = 75 / 0.25 = 300; 40% of 300 = 120.",
    Marks: 2,
    Negative_Marks: 0.5,
    Status: "published"
  }];
  const ws = XLSX.utils.json_to_sheet(sample, { header: EXCEL_COLUMNS });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "MCQs_Template");
  XLSX.writeFile(wb, "mcq_import_template.xlsx");
}

export async function parseAndValidateMCQExcel(file) {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: "array" });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { defval: "" });

  const [subjSnap, catSnap, existingMcqSnap] = await Promise.all([
    getDocs(collection(db, "subjects")),
    getDocs(collection(db, "categories")),
    getDocs(collection(db, "mcqs"))
  ]);

  const subjectMap = new Map(subjSnap.docs.map((d) => [d.data().name.trim().toLowerCase(), d.id]));
  const categoryMap = new Map(catSnap.docs.map((d) => [`${d.data().subjectId}:${d.data().name.trim().toLowerCase()}`, d.id]));
  const existingQuestions = new Set(existingMcqSnap.docs.map((d) => (d.data().question || "").trim().toLowerCase()));

  return rows.map((row, idx) => {
    const errors = [];
    const subjectName = String(row.Subject || "").trim();
    const categoryName = String(row.Category || "").trim();
    const subjectId = subjectMap.get(subjectName.toLowerCase()) || "";
    const categoryId = categoryMap.get(`${subjectId}:${categoryName.toLowerCase()}`) || "";
    const difficulty = String(row.Difficulty || "").trim().toLowerCase();
    const answer = String(row.Correct_Answer || "").trim().toUpperCase();
    const question = String(row.Question || "").trim();

    if (!question) errors.push("Missing Question");
    if (!subjectId) errors.push(`Unknown Subject "${subjectName}"`);
    if (!categoryId) errors.push(`Unknown Category "${categoryName}"`);
    if (!VALID_DIFFICULTIES.includes(difficulty)) errors.push("Invalid Difficulty");
    if (!["A", "B", "C", "D"].includes(answer)) errors.push("Correct_Answer must be A/B/C/D");
    if (!row.Option_A || !row.Option_B || !row.Option_C || !row.Option_D) errors.push("Missing one or more options");
    if (question && existingQuestions.has(question.toLowerCase())) errors.push("Duplicate question in DB");

    return {
      rowNumber: idx + 2,
      raw: row,
      normalized: {
        questionId: String(row.Question_ID || "").trim(),
        subjectId,
        categoryId,
        chapter: String(row.Chapter || "").trim(),
        ebookId: String(row.Ebook_ID || "").trim(),
        difficulty: VALID_DIFFICULTIES.includes(difficulty) ? difficulty : "medium",
        question,
        options: {
          A: String(row.Option_A || "").trim(),
          B: String(row.Option_B || "").trim(),
          C: String(row.Option_C || "").trim(),
          D: String(row.Option_D || "").trim()
        },
        correctAnswer: VALID_ANSWERS.includes(answer) ? answer : "A",
        explanation: String(row.Explanation || "").trim(),
        marks: Number(row.Marks) > 0 ? Number(row.Marks) : 1,
        negativeMarks: Number(row.Negative_Marks) >= 0 ? Number(row.Negative_Marks) : 0.25,
        status: String(row.Status || "published").toLowerCase() === "draft" ? "draft" : "published"
      },
      errors,
      valid: errors.length === 0
    };
  });
}

export async function bulkImportValidMCQs(validatedRows) {
  const validRows = validatedRows.filter((r) => r.valid);
  let imported = 0;
  for (let i = 0; i < validRows.length; i += 400) {
    const chunk = validRows.slice(i, i + 400);
    const batch = writeBatch(db);
    chunk.forEach((item) => {
      const mcqRef = doc(collection(db, "mcqs"));
      const solRef = doc(db, "mcqSolutions", mcqRef.id);
      const { correctAnswer, explanation, ...publicData } = item.normalized;
      batch.set(mcqRef, { ...publicData, createdAt: serverTimestamp() });
      batch.set(solRef, { mcqId: mcqRef.id, correctAnswer, explanation, updatedAt: serverTimestamp() });
      imported++;
    });
    await batch.commit();
  }
  showToast(`Imported ${imported} MCQs; ${validatedRows.length - imported} skipped/invalid.`, "success");
  return { imported, failed: validatedRows.length - imported };
}

export function exportMCQsToExcel(mcqRows, filename = "mcqs_export.xlsx") {
  const ws = XLSX.utils.json_to_sheet(mcqRows, { header: EXCEL_COLUMNS });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "MCQs");
  XLSX.writeFile(wb, filename);
}