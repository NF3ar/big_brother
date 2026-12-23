import { startMailer } from "../services/mailer";
import { UserService } from "../services/userService";

declare const app: { post(path: string, handler: (body: any) => void): void };
const service = new UserService();
startMailer();
app.post("/api/users", (body) => service.register(body));
