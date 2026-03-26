# Circle-Chat

> **LearnMate** — Your AI companion for deeper learning inside Circle.so communities.

A learning assistant API for Circle.so communities. Integrates with lesson pages to provide context-aware AI chat, PDF summaries, practice quizzes, and concept explanations.

## Features

- **Context-aware chat** — answers questions based strictly on lesson content
- **PDF summaries** — generates short or detailed downloadable summaries via PDFKit + Cloudinary
- **Practice quizzes** — creates multiple-choice questions at easy/medium/hard difficulty
- **Concept explanations** — detailed breakdowns of specific topics with examples

## Tech Stack

- **Runtime:** Node.js v24.x
- **Framework:** Express.js v5
- **AI:** OpenRouter API (Qwen3-Coder for chat, Claude 3.5 Sonnet for quizzes/explanations)
- **PDF:** PDFKit
- **Storage:** Cloudinary
- **Deploy:** Vercel

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment variables

Create a `.env` file in the project root:

```env
OPENROUTER_API_KEY=your_openrouter_api_key
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
CLOUDINARY_UPLOAD_PRESET=your_upload_preset  # optional
```

### 3. Start the server

```bash
node server.js
```

Server runs on `http://localhost:3000` (override with `PORT` env var).

## API

### `POST /api/chat`

Main endpoint for all interactions.

**Request body:**

```json
{
  "message": "Can you explain the main concept here?",
  "context": {
    "spaceName": "My Learning Space",
    "lessonTitle": "Introduction to Large Language Models",
    "url": "https://community.circle.so/lesson/123",
    "lessonContent": "Full lesson text..."
  }
}
```

**Response:**

```json
{
  "message": "Text response from AI",
  "files": [
    {
      "name": "summary-1234567890.pdf",
      "url": "https://res.cloudinary.com/...",
      "size": 12345,
      "type": "application/pdf"
    }
  ],
  "actions": []
}
```

### Function Calling

The AI automatically selects the appropriate tool based on the user's message:

| Tool | Parameters | Description |
|------|-----------|-------------|
| `generate_summary` | `format`: `"short"` \| `"detailed"` | Generates a PDF summary of the lesson |
| `create_quiz` | `num_questions`: number, `difficulty`: `"easy"` \| `"medium"` \| `"hard"` | Creates a multiple-choice quiz |
| `explain_concept` | `concept`: string | Explains a specific concept in depth |

## Deployment

The project is configured for [Vercel](https://vercel.com). All routes are rewritten to `server.js` via `vercel.json`.

```bash
vercel deploy
```
