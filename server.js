// server.js
require('dotenv').config();
const crypto = require('crypto'); // Add crypto for manual signing
const express = require('express');
const cors = require('cors');
const PDFDocument = require('pdfkit');
const fs = require('fs');
const path = require('path');
const cloudinary = require('cloudinary').v2;

const app = express();
app.use(cors());
app.use(express.json());

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || 'YOUR_KEY_HERE';

// Helper to sanitize env vars (remove "KEY=" prefixes and quotes)
const sanitizeEnv = (val, prefix) => {
    if (!val) return '';
    let clean = val.trim();
    // Remove "KEY=" prefix if present
    if (clean.toUpperCase().startsWith(prefix.toUpperCase() + '=')) {
        clean = clean.substring(prefix.length + 1).trim();
    }
    // Remove surrounding quotes if present (common copy-paste error from .env)
    if ((clean.startsWith('"') && clean.endsWith('"')) || (clean.startsWith("'") && clean.endsWith("'"))) {
        clean = clean.substring(1, clean.length - 1);
    }
    return clean;
};

// Configure Cloudinary
cloudinary.config({ 
    cloud_name: sanitizeEnv(process.env.CLOUDINARY_CLOUD_NAME, 'CLOUDINARY_CLOUD_NAME'), 
    api_key: sanitizeEnv(process.env.CLOUDINARY_API_KEY, 'CLOUDINARY_API_KEY'), 
    api_secret: sanitizeEnv(process.env.CLOUDINARY_API_SECRET, 'CLOUDINARY_API_SECRET') 
});

// app.use('/files', express.static('public')); // Disabled for Vercel

// Single endpoint - this is all you need!
app.post('/api/chat', async (req, res) => {
    try {
        const { message, context } = req.body;
        
        console.log('Received message:', message);
        console.log('Page context:', context);
        
        // Prepare the system prompt with page context
        const systemPrompt = `You are a learning assistant for Circle.so lessons.

Current Lesson Context:
- Space: ${context.spaceName || 'Unknown'}
- Lesson Title: ${context.lessonTitle || 'Unknown'}
- Page URL: ${context.url || 'Unknown'}
- Lesson Content: ${context.lessonContent?.substring(0, 3000) || 'No content available'}

CRITICAL INSTRUCTIONS:
1. ALWAYS base your answers ONLY on the lesson content provided above. Do NOT make up information.
2. The lesson title provided is the CURRENT lesson. Use this exact title in your responses.
3. When summarizing, use ONLY the content from "Lesson Content" above - do not invent details.
4. FIRST, answer the user's question directly using the lesson content.
5. THEN, ask if they would like a downloadable PDF summary or a practice quiz.

Do NOT call 'generate_summary' unless the user EXPLICITLY asks for a "PDF" or "download".`;

        // Define functions for OpenRouter function calling
        const functions = [
            {
                type: "function",
                function: {
                    name: "generate_summary",
                    description: "Generate a downloadable PDF summary of the lesson content",
                    parameters: {
                        type: "object",
                        properties: {
                            format: {
                                type: "string",
                                enum: ["short", "detailed"],
                                description: "The format of the summary"
                            }
                        },
                        required: ["format"]
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "create_quiz",
                    description: "Create practice quiz questions from the lesson",
                    parameters: {
                        type: "object",
                        properties: {
                            num_questions: {
                                type: "number",
                                description: "Number of questions to generate"
                            },
                            difficulty: {
                                type: "string",
                                enum: ["easy", "medium", "hard"],
                                description: "Difficulty level of questions"
                            }
                        },
                        required: ["num_questions"]
                    }
                }
            },
            {
                type: "function",
                function: {
                    name: "explain_concept",
                    description: "Provide detailed explanation of a specific concept from the lesson",
                    parameters: {
                        type: "object",
                        properties: {
                            concept: {
                                type: "string",
                                description: "The concept to explain"
                            }
                        },
                        required: ["concept"]
                    }
                }
            }
        ];

        // Call OpenRouter API with function calling
        const openRouterResponse = await fetch('https://openrouter.ai/api/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': context.url || 'https://your-circle-community.com',
                'X-Title': 'Circle.so Learning Assistant'
            },
            body: JSON.stringify({
                model: 'qwen/qwen3-coder',
                messages: [
                    {
                        role: 'system',
                        content: systemPrompt
                    },
                    {
                        role: 'user',
                        content: message
                    }
                ],
                tools: functions,
                tool_choice: 'auto' // Let OpenRouter decide when to use functions
            })
        });

        if (!openRouterResponse.ok) {
            const errorText = await openRouterResponse.text();
            console.error('OpenRouter error:', errorText);
            throw new Error(`OpenRouter API failed: ${openRouterResponse.status}`);
        }

        const data = await openRouterResponse.json();
        console.log('OpenRouter response:', JSON.stringify(data, null, 2));

        // Check if OpenRouter wants to call a function
        const assistantMessage = data.choices[0].message;
        
        if (assistantMessage.tool_calls && assistantMessage.tool_calls.length > 0) {
            // OpenRouter wants to use a function!
            const toolCall = assistantMessage.tool_calls[0];
            const functionName = toolCall.function.name;
            const functionArgs = JSON.parse(toolCall.function.arguments);
            
            console.log('Function call requested:', functionName, functionArgs);
            
            // Execute the function
            const functionResult = await executeFunction(functionName, functionArgs, context);
            
            // Send function result back to OpenRouter
            const secondResponse = await fetch('https://openrouter.ai/api/v1/chat/completions', {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                    'Content-Type': 'application/json',
                    'HTTP-Referer': context.url || 'https://your-circle-community.com',
                    'X-Title': 'Circle.so Learning Assistant'
                },
                body: JSON.stringify({
                    model: 'qwen/qwen3-coder',
                    messages: [
                        {
                            role: 'system',
                            content: systemPrompt
                        },
                        {
                            role: 'user',
                            content: message
                        },
                        assistantMessage,
                        {
                            role: 'tool',
                            tool_call_id: toolCall.id,
                            content: JSON.stringify(functionResult)
                        }
                    ],
                    tools: functions
                })
            });

            const secondData = await secondResponse.json();
            let finalMessage = secondData.choices[0].message.content;
            
            // Only show errors if file generation failed
            if (functionResult.error) {
                finalMessage += `\n\n❌ **Error generating file:** ${functionResult.error}`;
            }
            // Note: File links are NOT appended here. The frontend should use the 'files' array in the response.
            
            // Return response with any files generated
            return res.json({
                message: finalMessage,
                files: functionResult.files || [],
                actions: []
            });
        }
        
        // No function call - just return the message
        return res.json({
            message: assistantMessage.content,
            files: [],
            actions: []
        });

    } catch (error) {
        console.error('Server error:', error);
        res.status(500).json({
            error: 'Failed to process request',
            message: error.message
        });
    }
});

// Function execution logic
async function executeFunction(functionName, args, context) {
    console.log(`Executing function: ${functionName}`);
    
    switch (functionName) {
        case 'generate_summary':
            return await generateSummary(args, context);
        
        case 'create_quiz':
            return await createQuiz(args, context);
        
        case 'explain_concept':
            return await explainConcept(args, context);
        
        default:
            return { error: `Unknown function: ${functionName}` };
    }
}

// Function implementations
async function generateSummary(args, context) {
    const { format } = args;
    
    // Use OpenRouter to generate summary content
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model: 'qwen/qwen3-coder',
            messages: [{
                role: 'user',
                content: `Create a ${format} summary of EXACTLY this lesson (do not change the lesson title or content):

Lesson Title: ${context.lessonTitle}
Lesson Content: ${context.lessonContent}

IMPORTANT: Use the EXACT lesson title "${context.lessonTitle}" in your summary header. Do NOT substitute a different lesson number or title.
Provide key points, main concepts, and takeaways in a clear format based ONLY on the content above.`
            }]
        })
    });

    const data = await response.json();
    const summaryText = data.choices[0].message.content;
    
    // Check for upload preset (unsigned upload - no signature needed!)
    const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET;
    const cloudName = process.env.CLOUDINARY_CLOUD_NAME ? process.env.CLOUDINARY_CLOUD_NAME.trim() : '';
    
    if (!cloudName) {
        console.error('Cloudinary cloud_name missing');
        return {
            success: false,
            error: 'Server configuration error: CLOUDINARY_CLOUD_NAME missing',
            summary: summaryText,
            files: []
        };
    }

    const public_id = `summary-${Date.now()}`;

    // Generate PDF and upload to Cloudinary using UNSIGNED upload (no signature!)
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ margin: 50 });
        const buffers = [];
        
        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', async () => {
            const pdfData = Buffer.concat(buffers);
            const base64Data = pdfData.toString('base64');
            const dataUri = `data:application/pdf;base64,${base64Data}`;
            
            try {
                // Use unsigned upload with upload_preset
                const formBody = new URLSearchParams();
                formBody.append('file', dataUri);
                formBody.append('upload_preset', uploadPreset || 'ml_default');
                formBody.append('public_id', public_id);

                const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                    body: formBody.toString()
                });
                
                const result = await uploadRes.json();
                
                if (!uploadRes.ok || result.error) {
                    throw new Error(result.error?.message || 'Upload failed');
                }

                resolve({
                    success: true,
                    summary: summaryText,
                    files: [{
                        name: `${public_id}.pdf`,
                        url: result.secure_url, 
                        size: result.bytes,
                        type: 'application/pdf'
                    }]
                });
            } catch (error) {
                console.error('Cloudinary upload error:', error);
                resolve({ 
                    success: false, 
                    error: `Failed to upload PDF: ${error.message}`,
                    summary: summaryText,
                    files: [] 
                });
            }
        });

        // Add content to PDF
        doc.fontSize(20).text(context.lessonTitle || 'Lesson Summary', { align: 'center' });
        doc.moveDown(2);
        doc.fontSize(12).text(summaryText, { align: 'left' });
        doc.end();
    });
}

async function createQuiz(args, context) {
    const { num_questions, difficulty = 'medium' } = args;
    
    // Use OpenRouter to generate quiz
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model: 'anthropic/claude-3.5-sonnet',
            messages: [{
                role: 'user',
                content: `Create ${num_questions} ${difficulty} multiple-choice questions based on this lesson:

${context.lessonContent}

Format each question as:
Q: [question]
A) [option]
B) [option]
C) [option]
D) [option]
Correct: [letter]`
            }]
        })
    });

    const data = await response.json();
    const quiz = data.choices[0].message.content;
    
    return {
        success: true,
        quiz: quiz,
        files: []
    };
}

async function explainConcept(args, context) {
    const { concept } = args;
    
    // Use OpenRouter to explain the concept
    const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            model: 'anthropic/claude-3.5-sonnet',
            messages: [{
                role: 'user',
                content: `Explain the concept of "${concept}" from this lesson in detail with examples:

Lesson content: ${context.lessonContent}

Provide:
1. Simple explanation
2. Real-world examples
3. Related concepts
4. Common misconceptions`
            }]
        })
    });

    const data = await response.json();
    const explanation = data.choices[0].message.content;
    
    return {
        success: true,
        explanation: explanation
    };
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
    console.log(`Endpoint: http://localhost:${PORT}/api/chat`);
});