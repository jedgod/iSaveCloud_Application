import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
@WebSocketGateway({namespace:'collaboration',cors:{origin:true,credentials:true}})
export class CollaborationGateway {
  @WebSocketServer() server!: Server;
  @SubscribeMessage('join-room') joinRoom(@ConnectedSocket() socket:Socket,@MessageBody() body:{roomId:string}) {
    socket.join(body.roomId); socket.to(body.roomId).emit('presence:joined',{socketId:socket.id}); return {joined:true,roomId:body.roomId};
  }
  @SubscribeMessage('comment:create') createComment(@ConnectedSocket() socket:Socket,@MessageBody() body:any) {
    this.server.to(body.roomId).emit('comment:created',{...body,socketId:socket.id,createdAt:new Date().toISOString()}); return {ok:true};
  }
  @SubscribeMessage('presence:update') updatePresence(@ConnectedSocket() socket:Socket,@MessageBody() body:any) {
    socket.to(body.roomId).emit('presence:updated',{...body,socketId:socket.id});
  }
}
