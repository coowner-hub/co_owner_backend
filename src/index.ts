import envConfig from "./config/env.config";
import express,{Request,Response} from "express";
import errorMiddleware from "./middlewares/error.middleware";
import notFoundMiddleware from "./middlewares/not-found.middleware";
import requestLogger from "./middlewares/request-logger.middleware";
import logger from "./config/logger";
const app = express();

// logger rigister 

app.use(requestLogger)

//middlewares 

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/",(_req : Request,res :Response)=>{
    res.status(200).json({
        success : true,
        message : "Api Working !"
    })
})

// Routes
// app.use("/api/v1/auth", authRoutes);
// app.use("/api/v1/users", userRoutes);

// Handle unknown routes
app.use(notFoundMiddleware);

// Global error handler (always last)
app.use(errorMiddleware);

const PORT = envConfig.PORT;
app.listen(PORT , ()=>{
    console.log(`server start at http://localhost:${PORT}`)
    logger.info(`server start at http://localhost:${PORT}`)
})