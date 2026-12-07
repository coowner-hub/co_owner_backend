import dotenv from "dotenv" ;
dotenv.config();
import express from "express";

const app = express();

const PORT = process.env.PORT || 8000;
app.listen(PORT , ()=>{
    console.log(`server start at http://localhost:${PORT}`)
})