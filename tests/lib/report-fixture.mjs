export function report(day,user='7',rows=[['101','1','1 : 00'],['102','','0 : 30']],total='1 : 30'){
  const row=(type,values)=>'<div class="'+type+'">'+values.map(v=>'<div class="main-grid-cell">'+v+'</div>').join('')+'</div>';
  const grid=(id,head,body)=>'<div class="main-grid-table timecontrol_rs_table_'+id+'">'+row('main-grid-row-head',head)+body+'</div>';
  const tasks=rows.map(([id,g,t])=>row('userTaskList',['<a href="/workgroups/group/'+g+'/tasks/">Group</a>','',
    '<a href="/workgroups/group/'+g+'/tasks/task/view/'+id+'/">Same &amp; title</a>',t])).join('');
  return '<html><body><form action="/services/timecontrol-new/"><input name="date_from" value="'+day+'"><input name="date_to" value="'+day+'">'+
    ('<input name="user_id[]" type="checkbox" checked value="'+user+'">').repeat(2)+'<input name="task_id" value=""></form>'+
    '<div class="timecontrol_rs_table__wrapper">'+
    grid(1,['Group','User','Task','Period'],row('user_row',['','<a href="/company/personal/user/'+user+'/">Me</a>','Total',total])+tasks)+
    grid(2,[day],row('user_row',[total])+rows.map(r=>row('userTaskList',[r[2]])).join(''))+
    '</div><img src="/forbidden"><script>window.injectedReport=true</script></body></html>';
}
